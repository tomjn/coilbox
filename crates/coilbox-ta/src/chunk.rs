//! `SQSH` blocks, the compressed pieces both archive versions are made of.

use std::io::Read;

use flate2::read::ZlibDecoder;

use crate::bytes::{block, words};
use crate::Error;

pub(crate) const MARKER: &[u8; 4] = b"SQSH";

/// Marker, version, method, scrambled flag, then three `u32` values.
const HEADER: u32 = 19;

/// How far back an LZ77 match can reach.
const WINDOW: usize = 4096;

/// How large the block at the start of `bytes` says it is once unpacked.
pub(crate) fn stated_size(bytes: &[u8]) -> Result<u32, Error> {
    let [size] = words(bytes, "compressed block header", 11)?;
    Ok(size)
}

/// Unpacks the block at the start of `bytes`, which must hold `expected` bytes.
///
/// A small block can claim to unpack to 4 GiB, and zlib data can really do it.
/// So the size comes from the caller, and a block that states another is
/// refused before any of it is unpacked.
pub(crate) fn unpack(bytes: &[u8], expected: u32) -> Result<Vec<u8>, Error> {
    let header = block(bytes, "compressed block header", 0, 1, u64::from(HEADER))?;
    if !header.starts_with(MARKER) {
        return Err(Error::BadChunk("it does not start with SQSH"));
    }
    let (method, scrambled) = (header[5], header[6]);
    let [packed, stated, checksum] = words(bytes, "compressed block header", 7)?;
    if stated != expected {
        return Err(Error::BadChunk("it states the wrong size"));
    }
    let data = block(bytes, "compressed block", HEADER, u64::from(packed), 1)?;

    // The checksum covers the bytes as stored, before they are unscrambled.
    let sum = data
        .iter()
        .fold(0u32, |sum, &byte| sum.wrapping_add(u32::from(byte)));
    if sum != checksum {
        return Err(Error::BadChunk("its checksum is wrong"));
    }

    let mut data = data.to_vec();
    if scrambled != 0 {
        for (i, byte) in data.iter_mut().enumerate() {
            // The position is meant to wrap at a byte.
            let i = i as u8;
            *byte = byte.wrapping_sub(i) ^ i;
        }
    }

    let expected = expected as usize;
    let out = match method {
        0 => data,
        1 => lz77(&data, expected)?,
        2 => zlib(&data, expected)?,
        _ => return Err(Error::BadChunk("its compression method is unknown")),
    };
    if out.len() != expected {
        return Err(Error::BadChunk("it unpacks to the wrong size"));
    }
    Ok(out)
}

/// Stops one byte past `size`, so a block cannot unpack without end.
fn zlib(data: &[u8], size: usize) -> Result<Vec<u8>, Error> {
    let mut out = Vec::new();
    ZlibDecoder::new(data)
        .take(size as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|_| Error::BadChunk("its zlib data is damaged"))?;
    Ok(out)
}

/// Eight flag bits, lowest first, then an item for each. A 0 is one plain byte.
/// A 1 is a `u16`: 12 bits of position in the window and 4 of length less two.
/// Position 0 ends the data, which is why the window is filled from 1.
fn lz77(data: &[u8], size: usize) -> Result<Vec<u8>, Error> {
    const CUT_SHORT: Error = Error::BadChunk("its LZ77 data stops early");

    let mut window = [0u8; WINDOW];
    let mut at = 1;
    let mut out = Vec::new();
    let mut input = data.iter().copied();
    loop {
        let flags = input.next().ok_or(CUT_SHORT)?;
        for bit in 0..8 {
            let first = input.next().ok_or(CUT_SHORT)?;
            if flags >> bit & 1 == 0 {
                window[at] = first;
                at = (at + 1) % WINDOW;
                out.push(first);
            } else {
                let pair = u16::from_le_bytes([first, input.next().ok_or(CUT_SHORT)?]);
                let from = usize::from(pair >> 4);
                if from == 0 {
                    return Ok(out);
                }
                for step in 0..usize::from(pair & 15) + 2 {
                    let byte = window[(from + step) % WINDOW];
                    window[at] = byte;
                    at = (at + 1) % WINDOW;
                    out.push(byte);
                }
            }
            if out.len() > size {
                return Err(Error::BadChunk("it unpacks to the wrong size"));
            }
        }
    }
}
