//! Taking the secrets out of a JSON message before anybody gets to read it.
//!
//! The counterpart to [`crate::redact_line`] for the two lobby protocols that
//! carry JSON. Zero-K puts a command name in front of an object, and Tachyon
//! sends an object on its own.
//!
//! This edits the text and does not parse and rebuild it, so the reader sees the
//! fields in the order they crossed the wire, and a message that is cut short
//! still loses its secrets.

use std::borrow::Cow;

use crate::redact::REDACTED;

/// The fields that hold a secret, matched without regard to case because Zero-K
/// writes `Password` and Tachyon writes `password`.
const SECRET_FIELDS: [&str; 7] = [
    "Password",
    "PasswordHash",
    "EncryptedPasswordHash",
    "ScriptPassword",
    "SessionToken",
    "SteamAuthToken",
    "SignedChallengeToken",
];

/// One wire message with the value of every secret field replaced, at any depth.
///
/// A null or empty value stays, because it says that there is no password.
pub fn redact_json(line: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut copied = 0;
    let mut at = 0;
    while let Some(open) = line[at..].find('"').map(|i| at + i) {
        let close = string_end(line, open);
        at = close;
        let colon = skip_spaces(line, close);
        if !line[colon..].starts_with(':') || !is_secret(&line[open..close]) {
            continue;
        }
        let start = skip_spaces(line, colon + 1);
        let end = value_end(line, start);
        at = end;
        if matches!(line[start..end].trim_end(), "" | "null" | "\"\"") {
            continue;
        }
        out.push_str(&line[copied..start]);
        out.push('"');
        out.push_str(REDACTED);
        out.push('"');
        copied = end;
    }
    if copied == 0 {
        return Cow::Borrowed(line);
    }
    out.push_str(&line[copied..]);
    Cow::Owned(out)
}

/// Whether a quoted field name is one of [`SECRET_FIELDS`].
fn is_secret(quoted: &str) -> bool {
    serde_json::from_str::<String>(quoted).is_ok_and(|name| {
        SECRET_FIELDS
            .iter()
            .any(|secret| secret.eq_ignore_ascii_case(&name))
    })
}

/// Where the string whose opening quote is at `open` ends, past its closing
/// quote. The end of the line when it has none.
fn string_end(line: &str, open: usize) -> usize {
    let mut escaped = false;
    for (i, byte) in line.bytes().enumerate().skip(open + 1) {
        match byte {
            _ if escaped => escaped = false,
            b'\\' => escaped = true,
            b'"' => return i + 1,
            _ => {}
        }
    }
    line.len()
}

/// Where the value at `start` ends. An object or a list ends where it starts, so
/// that the fields inside it are read in their turn.
fn value_end(line: &str, start: usize) -> usize {
    let rest = &line[start..];
    if rest.starts_with('"') {
        string_end(line, start)
    } else if rest.starts_with(['{', '[']) {
        start
    } else {
        rest.find([',', '}', ']']).map_or(line.len(), |i| start + i)
    }
}

fn skip_spaces(line: &str, from: usize) -> usize {
    line.len() - line[from..].trim_start().len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::path::Path;

    /// Fields whose names sound secret and are not, each with the reason.
    const NOT_SECRET: [(&str, &str); 2] = [
        ("gameArchiveHash", "the checksum of a public download"),
        ("mapArchiveHash", "the checksum of a public download"),
    ];

    /// Fields the Zero-K server knows and coilbox neither reads nor sends. They
    /// stay hidden, because the console shows a line as it arrived.
    const ZEROK_NOT_LISTED: [&str; 4] = [
        "EncryptedPasswordHash",
        "SessionToken",
        "SteamAuthToken",
        "SignedChallengeToken",
    ];

    fn json_keys(value: &serde_json::Value, keys: &mut BTreeSet<String>) {
        match value {
            serde_json::Value::Object(fields) => {
                for (key, value) in fields {
                    keys.insert(key.clone());
                    json_keys(value, keys);
                }
            }
            serde_json::Value::Array(items) => {
                items.iter().for_each(|item| json_keys(item, keys));
            }
            _ => {}
        }
    }

    /// Either protocol can gain a field, and this is what says that somebody has
    /// to decide whether the console may show it.
    #[test]
    fn every_field_that_sounds_secret_is_hidden_or_known_not_to_be() {
        let crates = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let read = |path: &Path| {
            std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        };
        let mut names = BTreeSet::new();

        names.extend(
            coilbox_zerok_protocol::types::field_names()
                .into_iter()
                .chain(ZEROK_NOT_LISTED)
                .map(str::to_owned),
        );
        let schema = read(&crates.join("coilbox-tachyon-protocol/schema/compiled.json"));
        json_keys(
            &serde_json::from_str(&schema).expect("the schema is JSON"),
            &mut names,
        );

        let decided: Vec<&str> = SECRET_FIELDS
            .into_iter()
            .chain(NOT_SECRET.map(|(name, _)| name))
            .collect();
        // This also proves that both lists above were read.
        for name in &decided {
            assert!(names.contains(*name), "neither protocol has {name}");
        }
        let undecided: Vec<&String> = names
            .iter()
            .filter(|name| {
                let lower = name.to_ascii_lowercase();
                ["password", "token", "hash"]
                    .iter()
                    .any(|word| lower.contains(word))
            })
            .filter(|name| !decided.iter().any(|known| known.eq_ignore_ascii_case(name)))
            .collect();
        assert!(
            undecided.is_empty(),
            "add each of these to SECRET_FIELDS or to NOT_SECRET: {undecided:?}"
        );
    }

    #[test]
    fn every_secret_field_is_hidden_and_the_rest_keeps_its_order() {
        for field in SECRET_FIELDS {
            assert_eq!(
                redact_json(&format!(
                    r#"Command {{"Name":"alice","{field}":"made-up","BattleID":3}}"#
                )),
                format!(r#"Command {{"Name":"alice","{field}":"<redacted>","BattleID":3}}"#)
            );
        }
    }

    #[test]
    fn a_nested_field_is_hidden_whatever_its_case() {
        assert_eq!(
            redact_json(r#"{"data":[{"ip":"192.0.2.1", "password" : "made-up"}],"n":1}"#),
            r#"{"data":[{"ip":"192.0.2.1", "password" : "<redacted>"}],"n":1}"#
        );
        assert_eq!(
            redact_json(r#"{"Password":{"password":"made-up"}}"#),
            r#"{"Password":{"password":"<redacted>"}}"#
        );
    }

    #[test]
    fn a_value_with_quotes_in_it_is_hidden_whole() {
        assert_eq!(
            redact_json(r#"JoinBattle {"Password":"made \"up\", caf\u00e9 \\","BattleID":3}"#),
            r#"JoinBattle {"Password":"<redacted>","BattleID":3}"#
        );
    }

    #[test]
    fn a_message_that_does_not_parse_still_loses_its_secret() {
        assert_eq!(
            redact_json(r#"Login {"Name":"alice","PasswordHash":"made-u"#),
            r#"Login {"Name":"alice","PasswordHash":"<redacted>""#
        );
        assert_eq!(
            redact_json(r#"Login {"PasswordHash":12345}"#),
            r#"Login {"PasswordHash":"<redacted>"}"#
        );
    }

    #[test]
    fn a_message_with_no_secret_is_untouched() {
        for line in [
            "",
            "nonsense",
            r#"Welcome {"Engine":"105.1.1","UserCount":3}"#,
            r#"JoinBattle {"BattleID":3,"Password":null}"#,
            r#"JoinChannel {"ChannelName":"zk","Password":""}"#,
            r#"Say {"Text":"Password","User":"alice"}"#,
            r#"Say {"Text":"the \"Password\": field","User":"alice"}"#,
        ] {
            assert!(
                matches!(redact_json(line), Cow::Borrowed(kept) if kept == line),
                "{line} was rewritten"
            );
        }
    }
}
