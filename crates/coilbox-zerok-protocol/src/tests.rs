//! What each message reads and writes, and the wire line around it.
//!
//! `samples.json` has two bodies for every type in the list. `full` has every
//! field set. `empty` is what the type writes after it read `{}`, so it names the
//! fields that are always written. The tests make the other cases out of those.

use super::*;
use serde_json::{json, Map, Value};
use types::*;

pub(crate) type Rewrite = fn(&Value) -> Result<Value, serde_json::Error>;

/// Reads a body as one type and writes it out again. It goes through text,
/// because that is what crosses the wire.
pub(crate) fn rewrite<T: serde::Serialize + serde::de::DeserializeOwned>(
    body: &Value,
) -> Result<Value, serde_json::Error> {
    let read: T = serde_json::from_str(&body.to_string())?;
    serde_json::from_str(&serde_json::to_string(&read)?)
}

struct Sample {
    name: &'static str,
    rewrite: Rewrite,
    full: Map<String, Value>,
    empty: Map<String, Value>,
}

fn samples() -> Vec<Sample> {
    let mut data: Map<String, Value> =
        serde_json::from_str(include_str!("samples.json")).expect("the samples are JSON");
    let samples = REWRITE
        .iter()
        .map(|&(name, rewrite)| {
            let sample = data
                .remove(name)
                .unwrap_or_else(|| panic!("{name} has no sample"));
            let part = |part: &str| sample[part].as_object().expect("it is an object").clone();
            Sample {
                name,
                rewrite,
                full: part("full"),
                empty: part("empty"),
            }
        })
        .collect();
    assert!(data.is_empty(), "samples of nothing in the list: {data:?}");
    samples
}

impl Sample {
    fn writes(&self, body: Map<String, Value>) -> Value {
        let body = Value::Object(body);
        (self.rewrite)(&body).unwrap_or_else(|e| panic!("{} with {body}: {e}", self.name))
    }

    fn full_with(&self, field: &str, value: Value) -> Map<String, Value> {
        let mut body = self.full.clone();
        body.insert(field.to_string(), value);
        body
    }
}

#[test]
fn the_samples_have_every_field_in_the_list() {
    let mut listed = field_names();
    listed.sort_unstable();
    listed.dedup();
    let mut sampled = std::collections::BTreeSet::new();
    // `BattleUpdate` and `OpenBattle` hold a part of a header, and the header
    // has a sample of its own.
    for sample in samples() {
        sampled.extend(sample.full.keys().cloned());
    }
    assert_eq!(listed, sampled.into_iter().collect::<Vec<_>>());
}

#[test]
fn a_full_body_comes_back_as_it_went_in() {
    for sample in samples() {
        assert_eq!(
            sample.writes(sample.full.clone()),
            Value::Object(sample.full.clone()),
            "{}",
            sample.name
        );
    }
}

#[test]
fn an_empty_body_reads_as_zeroes_and_nothing_else() {
    for sample in samples() {
        assert_eq!(
            sample.writes(Map::new()),
            Value::Object(sample.empty.clone()),
            "{}",
            sample.name
        );
    }
}

#[test]
fn a_missing_field_costs_that_field_alone() {
    for sample in samples() {
        for field in sample.full.keys() {
            let mut body = sample.full.clone();
            body.remove(field);
            let mut wanted = body.clone();
            if let Some(zero) = sample.empty.get(field) {
                wanted.insert(field.clone(), zero.clone());
            }
            assert_eq!(
                sample.writes(body),
                Value::Object(wanted),
                "{} without {field}",
                sample.name
            );
        }
    }
}

#[test]
fn null_reads_as_missing_where_a_field_can_be_missing_and_is_refused_elsewhere() {
    for sample in samples() {
        for field in sample.full.keys() {
            let body = sample.full_with(field, Value::Null);
            if sample.empty.contains_key(field) {
                assert!(
                    (sample.rewrite)(&Value::Object(body)).is_err(),
                    "{} took null for {field}",
                    sample.name
                );
            } else {
                let mut wanted = sample.full.clone();
                wanted.remove(field);
                assert_eq!(
                    sample.writes(body),
                    Value::Object(wanted),
                    "{} with null for {field}",
                    sample.name
                );
            }
        }
    }
}

#[test]
fn a_field_we_do_not_know_is_skipped() {
    for sample in samples() {
        let body = sample.full_with("SomethingNew", json!({"a": [1, null]}));
        assert_eq!(
            sample.writes(body),
            Value::Object(sample.full.clone()),
            "{}",
            sample.name
        );
    }
}

#[test]
fn a_choice_travels_as_its_number_and_an_unknown_one_is_kept() {
    // Every field that holds a choice, with the numbers that have a meaning.
    for (name, field, known) in [
        ("LoginResponse", "ResultCode", 0..12),
        ("RegisterResponse", "ResultCode", 0..12),
        ("SetAccountRelation", "Relation", 0..3),
        ("Say", "Place", 0..6),
        ("BattleHeader", "Mode", 0..7),
        ("UpdateUserBattleStatus", "Sync", 0..3),
    ] {
        let samples = samples();
        let sample = samples.iter().find(|s| s.name == name).expect(name);
        for number in known.chain([-1, 9999]) {
            let body = sample.full_with(field, json!(number));
            assert_eq!(sample.writes(body.clone()), Value::Object(body), "{name}");
        }
        let words = sample.full_with(field, json!("Teams"));
        assert!((sample.rewrite)(&Value::Object(words)).is_err(), "{name}");
    }
}

#[test]
fn each_number_means_what_it_means_to_the_server() {
    use LoginResult as L;
    use RegisterResult as R;
    fn check<T: From<i32> + PartialEq + std::fmt::Debug>(numbers: &[(i32, T)]) {
        for (number, meaning) in numbers {
            assert_eq!(&T::from(*number), meaning);
        }
    }
    check(&[
        (0, L::Accepted),
        (1, L::Other(1)),
        (2, L::BadName),
        (3, L::WrongPassword),
        (4, L::Banned),
        (5, L::SteamNotVerified),
        (6, L::TooManyAttempts),
        (7, L::SteamNotLinked),
        (8, L::SteamLinkedElsewhere),
        (9, L::ServerFull),
        (10, L::BadSignature),
        (11, L::SignatureKeyUnknown),
        (12, L::Other(12)),
    ]);
    check(&[
        (0, R::Accepted),
        (1, R::AlreadySignedIn),
        (2, R::NameTaken),
        (3, R::BadPassword),
        (4, R::Banned),
        (5, R::BadNameCharacters),
        (6, R::SteamNotVerified),
        (7, R::SteamHasAccount),
        (8, R::NoPasswordOrSteam),
        (9, R::TooManyAttempts),
        (10, R::SameSteamAccount),
        (11, R::SameNameAndPassword),
        (12, R::Other(12)),
    ]);
    check(&[
        (0, Relation::None),
        (1, Relation::Friend),
        (2, Relation::Ignore),
    ]);
    check(&[
        (0, SayPlace::Channel),
        (1, SayPlace::Battle),
        (2, SayPlace::Person),
        (3, SayPlace::BattleWhisper),
        (4, SayPlace::Match),
        (5, SayPlace::Notice),
    ]);
    check(&[
        (0, BattleMode::Custom),
        (1, BattleMode::Other(1)),
        (2, BattleMode::PlanetWars),
        (3, BattleMode::OneVsOne),
        (4, BattleMode::FreeForAll),
        (5, BattleMode::Coop),
        (6, BattleMode::Teams),
    ]);
    check(&[
        (0, SyncStatus::Unknown),
        (1, SyncStatus::Synced),
        (2, SyncStatus::Unsynced),
    ]);
}

#[test]
fn a_date_stays_the_text_the_server_wrote() {
    for written in [
        "2026-05-11T18:53:17Z",
        "2026-05-11T18:53:17.1234567Z",
        "2026-05-11T18:53:17+02:00",
        "2026-05-11T18:53:17",
        "",
    ] {
        let body = json!({ "AwaySince": written }).to_string();
        let ZerokMessage::User(user) = ZerokMessage::decode("User", &body) else {
            panic!("User did not decode with a date of {written}");
        };
        assert_eq!(user.away_since.as_deref(), Some(written));
    }
}

#[test]
fn every_message_is_read_by_its_own_name() {
    let mut seen = std::collections::BTreeSet::new();
    for (name, _) in COMMANDS {
        assert!(seen.insert(*name), "{name} is in the list twice");
        let read = ZerokMessage::decode(name, "{}");
        assert_eq!(read.name(), *name);
        assert!(
            !matches!(
                read,
                ZerokMessage::Unknown { .. } | ZerokMessage::Invalid { .. }
            ),
            "{name} was not read"
        );
    }
    assert_eq!(Login::NAME, "Login");
    assert_eq!(Login::DIRECTION, Direction::Client);
    assert_eq!(Welcome::DIRECTION, Direction::Server);
    assert_eq!(Say::DIRECTION, Direction::Both);
}

#[test]
fn every_refusal_we_know_has_words() {
    for number in 0..12 {
        let login = LoginResult::from(number);
        assert_eq!(login.reason().is_none(), [0, 1].contains(&number));
        // The login form offers a new password for a reason that says
        // "password", so only one of them may.
        assert_eq!(
            login.reason().is_some_and(|why| why.contains("password")),
            login == LoginResult::WrongPassword
        );
        assert_eq!(RegisterResult::from(number).reason().is_none(), number == 0);
    }
}

#[test]
fn an_unknown_command_is_shown_rather_than_dropped() {
    let decoded = ZerokMessage::decode("SomethingNew", r#"{"a":1}"#);
    match &decoded {
        ZerokMessage::Unknown { name, body } => {
            assert_eq!(name, "SomethingNew");
            assert_eq!(body, r#"{"a":1}"#);
        }
        other => panic!("expected Unknown, got {other:?}"),
    }
    assert_eq!(decoded.name(), "SomethingNew");
}

#[test]
fn a_body_that_does_not_fit_names_the_command_it_came_under() {
    let decoded = ZerokMessage::decode("RejoinOption", r#"{"BattleID":"not a number"}"#);
    match &decoded {
        ZerokMessage::Invalid { name, error, .. } => {
            assert_eq!(name, "RejoinOption");
            assert!(!error.is_empty(), "the parse failure is worth showing");
        }
        other => panic!("expected Invalid, got {other:?}"),
    }
    assert_eq!(decoded.name(), "RejoinOption");
}

// -------------------------------------------------------------------------
// The wire line.
// -------------------------------------------------------------------------

#[test]
fn a_line_splits_on_the_first_space_only() {
    let line = r#"Say {"Text":"hello there","Place":0}"#;
    let (name, body) = line::split_line(line).expect("it is a line");
    assert_eq!(name, "Say");
    // The whole point: the body keeps the spaces inside it.
    assert_eq!(body, r#"{"Text":"hello there","Place":0}"#);
}

#[test]
fn a_line_with_no_space_is_not_a_line() {
    assert_eq!(line::split_line("Welcome"), None);
    assert_eq!(line::split_line(""), None);
    assert_eq!(line::parse_line("Welcome"), None);
}

#[test]
fn leading_spaces_are_skipped_as_the_server_skips_them() {
    let (name, body) = line::split_line("   Welcome {}").expect("it is a line");
    assert_eq!(name, "Welcome");
    assert_eq!(body, "{}");
}

#[test]
fn an_empty_body_still_names_its_command() {
    let (name, body) = line::split_line("Welcome {}").expect("it is a line");
    assert_eq!(name, "Welcome");
    assert_eq!(body, "{}");
    assert!(matches!(
        line::parse_line("Welcome {}"),
        Some(ZerokMessage::Welcome(_))
    ));
}

#[test]
fn a_command_goes_out_as_its_name_then_its_json() {
    let line = line::to_line(&LeaveChannel {
        channel_name: Some("main".into()),
    })
    .expect("LeaveChannel serialises");
    assert_eq!(line, r#"LeaveChannel {"ChannelName":"main"}"#);

    // And straight back, which is what makes a round trip through the socket
    // worth trusting.
    let (name, body) = line::split_line(&line).expect("it is a line");
    assert_eq!(name, LeaveChannel::NAME);
    assert_eq!(
        ZerokMessage::decode(name, body),
        ZerokMessage::LeaveChannel(LeaveChannel {
            channel_name: Some("main".into()),
        })
    );
}

#[test]
fn a_battle_password_with_a_space_a_quote_or_non_ascii_survives_the_wire() {
    // The password is a JSON field, so unlike a TASServer join line it needs no
    // rule against a space. It must come back exactly as it went in.
    let password = "my pass \"quoted\" caf\u{e9} \u{2603}";
    for command_line in [
        line::to_line(&JoinBattle {
            battle_id: 42,
            password: Some(password.into()),
        })
        .expect("JoinBattle serialises"),
        line::to_line(&OpenBattle {
            header: Some(BattleHeader {
                password: Some(password.into()),
                ..BattleHeader::default()
            }),
        })
        .expect("OpenBattle serialises"),
    ] {
        assert!(line::is_wire_safe(&command_line));
        let (name, body) = line::split_line(&command_line).expect("it is a line");
        let found = match ZerokMessage::decode(name, body) {
            ZerokMessage::JoinBattle(join) => join.password,
            ZerokMessage::OpenBattle(open) => open.header.and_then(|h| h.password),
            other => panic!("decoded as {other:?}"),
        };
        assert_eq!(found.as_deref(), Some(password));
    }
}

#[test]
fn a_built_line_never_carries_a_break() {
    // A name or a body with a newline in it would read as two messages.
    let line = line::to_line(&Say {
        text: Some("first\nsecond".into()),
        ..Say::default()
    })
    .expect("Say serialises");
    assert!(line::is_wire_safe(&line), "serde_json escapes the break");
    assert!(!line::is_wire_safe("Say {}\nSay {}"));
    assert!(!line::is_wire_safe("Say {}\r\n"));
}
