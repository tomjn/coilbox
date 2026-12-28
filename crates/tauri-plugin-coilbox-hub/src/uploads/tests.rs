//! The app's side of an upload: the list of uploads under way and the consent
//! a track needs. The protocol's own tests are in `coilbox-hub-client`.

use super::*;

/// A game id as the hub's routes spell it.
const GAME_ID: &str = "9f2c4b1ad07e5386c1f4a92b6e8d0375";

fn claimable(sha256: &str, hub: &str, op_id: &str) -> UploadState {
    UploadState::fresh(
        op_id.into(),
        hub,
        "persepolis.sd7".into(),
        ArchiveKind::Map,
        sha256,
        10,
    )
}

// -------------------------------------------------------------- the registry

#[test]
fn starting_an_archive_that_is_already_on_its_way_answers_the_running_upload() {
    let sha = "d".repeat(64);
    let first = claimable(&sha, "https://hub.example", "first");
    assert!(claim(&first, &Arc::new(AtomicBool::new(false))).is_none());

    let again = claimable(&sha, "https://hub.example", "second");
    let running = claim(&again, &Arc::new(AtomicBool::new(false))).expect("the first one");

    assert_eq!(running.op_id, "first");
    assert!(list().iter().all(|s| s.op_id != "second"));
}

#[test]
fn a_finished_upload_is_replaced_by_the_next_send_of_the_same_archive() {
    let sha = "e".repeat(64);
    let first = claimable(&sha, "https://hub.example", "old");
    assert!(claim(&first, &Arc::new(AtomicBool::new(false))).is_none());
    let mut done = first.clone();
    done.phase = Phase::Done;
    done.outcome = Some(Outcome::Cancelled);
    update("old", &done);

    let next = claimable(&sha, "https://hub.example", "new");
    assert!(claim(&next, &Arc::new(AtomicBool::new(false))).is_none());

    let mine: Vec<String> = list()
        .into_iter()
        .filter(|s| s.sha256 == sha)
        .map(|s| s.op_id)
        .collect();
    assert_eq!(mine, vec!["new"]);
}

#[test]
fn the_same_archive_sent_to_a_second_hub_leaves_the_first_upload_in_the_list() {
    let sha = "c".repeat(64);
    let flag = Arc::new(AtomicBool::new(false));
    let second = Arc::new(AtomicBool::new(false));
    assert!(claim(&claimable(&sha, "https://a.example", "to-a"), &flag).is_none());
    assert!(claim(&claimable(&sha, "https://b.example", "to-b"), &second).is_none());

    let mut mine: Vec<String> = list()
        .into_iter()
        .filter(|s| s.sha256 == sha)
        .map(|s| s.op_id)
        .collect();
    mine.sort();
    assert_eq!(mine, vec!["to-a", "to-b"]);

    cancel("to-a");
    assert!(flag.load(Ordering::Relaxed));
    assert!(!second.load(Ordering::Relaxed));
}

#[test]
fn cancel_raises_the_flag_of_the_upload_it_is_given_and_no_other() {
    let sha = "f".repeat(64);
    let other = "9".repeat(64);
    let flag = Arc::new(AtomicBool::new(false));
    let untouched = Arc::new(AtomicBool::new(false));
    assert!(claim(&claimable(&sha, "https://hub.example", "mine"), &flag).is_none());
    assert!(claim(
        &claimable(&other, "https://hub.example", "theirs"),
        &untouched
    )
    .is_none());

    cancel("mine");
    cancel("nobody");

    assert!(flag.load(Ordering::Relaxed));
    assert!(!untouched.load(Ordering::Relaxed));
}

// ------------------------------------------------------------------- tracks

#[test]
fn a_track_is_not_sent_without_its_own_consent() {
    assert!(AssetUploadConsent::for_test()
        .admits_track(GAME_ID)
        .is_err());
}
