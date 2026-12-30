//! Work on the rows of a picture, shared between the cores.

use std::ops::Range;
use std::thread;

/// What `make` answers for each part of `rows`, from the first rows to the last.
pub(crate) fn bands<T: Send>(rows: usize, make: impl Fn(Range<usize>) -> T + Sync) -> Vec<T> {
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let each = rows.div_ceil(cores).max(1);
    let make = &make;
    thread::scope(|scope| {
        let parts: Vec<_> = (0..rows)
            .step_by(each)
            .map(|first| scope.spawn(move || make(first..(first + each).min(rows))))
            .collect();
        let parts = parts.into_iter();
        parts
            .map(|part| part.join().expect("a part of a picture can be made"))
            .collect()
    })
}
