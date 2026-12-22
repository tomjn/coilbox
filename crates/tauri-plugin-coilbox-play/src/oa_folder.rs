//! Reads which game folder Open Annihilation is set to use.
//!
//! Its `preferences.conf` also holds a password and an install ID, so only the
//! one key is read, and nothing else of the file is returned or logged.

use std::path::PathBuf;

const KEY: &str = "\"open-annihilation.game-directory\"";

/// The folder, if Open Annihilation records one that is there. Where the file
/// is has only been confirmed on macOS, so other systems answer `None`.
pub fn game_folder() -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let file = PathBuf::from(std::env::var_os("HOME")?)
        .join("Library/Application Support/net.coreprime.open-annihilation/preferences.conf");
    let folder = parse(&std::fs::read_to_string(file).ok()?)?;
    PathBuf::from(&folder).is_dir().then_some(folder)
}

/// The value of the key in a file of `"key" "value"` lines, where `\` escapes
/// the character after it.
fn parse(text: &str) -> Option<String> {
    let rest = text
        .lines()
        .find_map(|line| line.trim().strip_prefix(KEY))?;
    let mut chars = rest.trim_start().strip_prefix('"')?.chars();
    let mut value = String::new();
    loop {
        match chars.next()? {
            '"' => break,
            '\\' => value.push(chars.next()?),
            c => value.push(c),
        }
    }
    (!value.is_empty()).then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_folder_among_other_keys() {
        let text = "\"open-annihilation.password\" \"secret\"\n\
                    \"open-annihilation.game-directory\" \"/games/total a\"\n";
        assert_eq!(parse(text).as_deref(), Some("/games/total a"));
    }

    #[test]
    fn unescapes_backslashes() {
        let text = r#""open-annihilation.game-directory" "C:\\Games\\TA""#;
        assert_eq!(parse(text).as_deref(), Some(r"C:\Games\TA"));
    }

    #[test]
    fn a_missing_or_cut_short_key_gives_nothing() {
        assert_eq!(parse("\"open-annihilation.password\" \"x\""), None);
        assert_eq!(parse("\"open-annihilation.game-directory\" \"/games"), None);
    }
}
