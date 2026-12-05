//! What the runner tells the person reading its journal: one plain line per
//! step on stderr, with the time in UTC and the claim it is about.

use std::time::{SystemTime, UNIX_EPOCH};

/// Write one line. `claim` is the claim's id, or `None` for a line about the
/// runner itself.
pub fn line(claim: Option<&str>, message: &str) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    eprintln!("{}", format_line(secs, claim, message));
}

fn format_line(unix_secs: u64, claim: Option<&str>, message: &str) -> String {
    match claim {
        Some(id) => format!("{} [{id}] {message}", timestamp(unix_secs)),
        None => format!("{} {message}", timestamp(unix_secs)),
    }
}

/// `2026-12-05T21:24:37Z` for a time in Unix seconds.
pub fn timestamp(unix_secs: u64) -> String {
    let days = (unix_secs / 86_400) as i64;
    let rest = unix_secs % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

/// The calendar date of a day counted from 1970-01-01, by Howard Hinnant's
/// `civil_from_days`, which is exact for the proleptic Gregorian calendar.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_timestamp_is_utc_to_the_second() {
        assert_eq!(timestamp(0), "1970-01-01T00:00:00Z");
        // `date -u -r 1794787560` on macOS.
        assert_eq!(timestamp(1_794_787_560), "2026-11-16T00:06:00Z");
        assert_eq!(timestamp(951_782_400), "2000-02-29T00:00:00Z");
    }

    #[test]
    fn a_line_names_its_claim_when_it_has_one() {
        assert_eq!(
            format_line(0, Some("abc"), "fetching the replay"),
            "1970-01-01T00:00:00Z [abc] fetching the replay"
        );
        assert_eq!(
            format_line(0, None, "asking for work"),
            "1970-01-01T00:00:00Z asking for work"
        );
    }
}
