//! Reads from a byte slice that check the length first.

use crate::Error;

/// `count` records of `each` bytes from `offset`.
pub(crate) fn block<'a>(
    bytes: &'a [u8],
    what: &'static str,
    offset: u32,
    count: u64,
    each: u64,
) -> Result<&'a [u8], Error> {
    let size = bytes.len() as u64;
    let len = count.saturating_mul(each);
    let past_end = Error::PastEnd {
        what,
        offset: u64::from(offset),
        len,
        size,
    };
    match u64::from(offset).checked_add(len) {
        // Both ends fit in a usize, because the slice's own length does.
        Some(end) if end <= size => Ok(&bytes[offset as usize..end as usize]),
        _ => Err(past_end),
    }
}

/// `count` records of `N` bytes from `offset`.
pub(crate) fn records<'a, const N: usize>(
    bytes: &'a [u8],
    what: &'static str,
    offset: u32,
    count: u64,
) -> Result<&'a [[u8; N]], Error> {
    Ok(block(bytes, what, offset, count, N as u64)?.as_chunks().0)
}

/// `N` consecutive `u32` values from `offset`.
pub(crate) fn words<const N: usize>(
    bytes: &[u8],
    what: &'static str,
    offset: u32,
) -> Result<[u32; N], Error> {
    let block = records::<4>(bytes, what, offset, N as u64)?;
    Ok(std::array::from_fn(|i| u32::from_le_bytes(block[i])))
}

/// The text up to the first NUL, one character for each byte.
pub(crate) fn text(bytes: &[u8]) -> String {
    bytes
        .iter()
        .take_while(|&&byte| byte != 0)
        .map(|&byte| char::from(byte))
        .collect()
}
