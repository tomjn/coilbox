//! The fine grain of steel close up, for the Metal look (issue #7452). It is no material. The
//! engine repeats it over the whole map as its detail texture, and adds what is above or below
//! 127.5 to the ground. That is its mean, so from afar it changes nothing.

use super::{wave, Canvas, Random};
use crate::splat::value;

pub fn grain() -> Vec<u8> {
    let mut canvas = Canvas::new(|u, v, _| {
        // Of no direction, because the plates are brushed both ways.
        let specks =
            0.5 * value(u, v, 256, 1) + 0.3 * value(u, v, 171, 2) + 0.2 * value(u, v, 90, 3) - 0.5;
        [127.5 + 34.0 * specks; 3]
    });
    let random = &mut Random(7);
    for _ in 0..70 {
        let at = random.place();
        let way = random.direction();
        let tone = if random.next() < 0.6 { 170.0 } else { 90.0 };
        let long = random.within(15.0, 80.0);
        canvas.line(at, way, long, 0.8, |along, _| {
            ([tone; 3], 0.45 * wave(along))
        });
    }
    canvas.level(40, 1.0, [127.5; 3]);
    canvas.bytes()
}

#[cfg(test)]
mod tests {
    use sha2::{Digest, Sha256};

    #[test]
    fn it_is_grey_and_changes_nothing_from_afar() {
        let bytes = super::grain();
        assert_eq!(bytes.len(), 512 * 512 * 3);
        assert!(bytes.chunks(3).all(|pixel| pixel == [pixel[0]; 3]));
        let mean = bytes.iter().map(|&part| f64::from(part)).sum::<f64>() / bytes.len() as f64;
        assert!((mean - 127.5).abs() < 0.1, "{mean}");
        // The same on every computer, as the materials are.
        let digest = Sha256::digest(&bytes);
        assert_eq!(digest[..8], 0xc7f4_a11b_b34c_1be4_u64.to_be_bytes());
    }
}
