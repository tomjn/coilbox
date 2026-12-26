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
