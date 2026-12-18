//! One answer for each launch request, however many times it arrives.
//!
//! Tauri sends a pending command again after the page reloads, and a reload
//! can land at any point in a launch: before the engine has started, while it
//! runs, or just after it closes (issues #6223 and #6243). The run registry only
//! knows about an engine while its process is up, so on its own it cannot tell a
//! copy of a request from a new one in the first and last of those moments.
//!
//! [`Requests`] remembers the run id from the moment the request arrives. The
//! first request for an id does the work. A copy does none: it waits for the
//! first request's answer and gives that same answer, including how the game
//! ended. The answer is kept for the rest of the session, because a copy can
//! arrive after the game has closed. A run id is a fresh UUID for each launch,
//! so an entry only ever stands in for the one launch.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Condvar, Mutex};

enum State<T> {
    /// The first request has not answered yet.
    Waiting,
    Answered(T),
    /// The first request ended without answering.
    Abandoned,
}

struct Slot<T> {
    state: Mutex<State<T>>,
    changed: Condvar,
}

impl<T: Clone> Slot<T> {
    fn set(&self, state: State<T>) {
        *self.state.lock().unwrap() = state;
        self.changed.notify_all();
    }

    /// Block until the first request has ended. `None` when it ended without
    /// an answer.
    fn wait(&self) -> Option<T> {
        let state = self
            .changed
            .wait_while(self.state.lock().unwrap(), |s| matches!(s, State::Waiting))
            .unwrap();
        match &*state {
            State::Answered(answer) => Some(answer.clone()),
            _ => None,
        }
    }
}

type Slots<T> = Arc<Mutex<HashMap<String, Arc<Slot<T>>>>>;

/// The launch requests seen so far, by run id, and the answer each got.
pub(crate) struct Requests<T>(Slots<T>);

impl<T> Default for Requests<T> {
    fn default() -> Self {
        Self(Slots::default())
    }
}

impl<T> Clone for Requests<T> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

/// What the first request for a run id holds while it works. Dropping it
/// without an answer forgets the run id, so a later request can try again, and
/// wakes any copy waiting on it.
struct Pending<T: Clone> {
    slots: Slots<T>,
    run_id: String,
    slot: Arc<Slot<T>>,
    answered: bool,
}

impl<T: Clone> Pending<T> {
    fn answer(mut self, answer: T) {
        self.answered = true;
        self.slot.set(State::Answered(answer));
    }
}

impl<T: Clone> Drop for Pending<T> {
    fn drop(&mut self) {
        if !self.answered {
            self.slots.lock().unwrap().remove(&self.run_id);
            self.slot.set(State::Abandoned);
        }
    }
}

impl<T: Clone + Send + Sync + 'static> Requests<T> {
    /// Run `first` if this is the first request for `run_id`, and answer what it
    /// gives. For any later request with the same id, answer what the first
    /// one gave, waiting for it if it has not finished. `first` is not called
    /// for a copy.
    ///
    /// `None` means the first request ended without an answer, which happens
    /// when its task is dropped before it finishes.
    pub(crate) async fn once<Fut: Future<Output = T>>(
        &self,
        run_id: &str,
        first: impl FnOnce() -> Fut,
    ) -> Option<T> {
        let (slot, is_first) = {
            let mut slots = self.0.lock().unwrap();
            match slots.get(run_id) {
                Some(slot) => (slot.clone(), false),
                None => {
                    let slot = Arc::new(Slot {
                        state: Mutex::new(State::Waiting),
                        changed: Condvar::new(),
                    });
                    slots.insert(run_id.to_string(), slot.clone());
                    (slot, true)
                }
            }
        };
        if !is_first {
            return tauri::async_runtime::spawn_blocking(move || slot.wait())
                .await
                .ok()
                .flatten();
        }
        let pending = Pending {
            slots: self.0.clone(),
            run_id: run_id.to_string(),
            slot,
            answered: false,
        };
        let answer = first().await;
        pending.answer(answer.clone());
        Some(answer)
    }

    /// The answer the first request for `run_id` gives, waiting for it if it has
    /// not finished. `None` for a run id no request has carried, and when the
    /// first request ended without an answer.
    pub(crate) async fn answer_of(&self, run_id: &str) -> Option<T> {
        let slot = self.0.lock().unwrap().get(run_id).cloned()?;
        tauri::async_runtime::spawn_blocking(move || slot.wait())
            .await
            .ok()
            .flatten()
    }

    /// Block until a copy has joined the first request for `run_id` and is
    /// waiting on it. The map and the first request each hold the run's slot,
    /// and a copy takes a third hold when it arrives. For a test to release
    /// the first request only once a copy is waiting, with no sleep standing in
    /// for the copy's thread being scheduled.
    #[cfg(test)]
    pub(crate) fn wait_for_a_copy(&self, run_id: &str) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let holds = self.0.lock().unwrap().get(run_id).map(Arc::strong_count);
            if holds >= Some(3) {
                return;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "no copy of {run_id} was waiting on the first request while it worked"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;

    #[test]
    fn a_copy_gets_the_first_answer_and_does_not_run() {
        let requests = Requests::<String>::default();
        let runs = AtomicUsize::new(0);
        let work = |answer: &'static str| {
            runs.fetch_add(1, Ordering::SeqCst);
            async move { answer.to_string() }
        };

        let first = tauri::async_runtime::block_on(requests.once("a", || work("first")));
        let copy = tauri::async_runtime::block_on(requests.once("a", || work("copy")));
        let other = tauri::async_runtime::block_on(requests.once("b", || work("other")));

        assert_eq!(first.as_deref(), Some("first"));
        assert_eq!(copy.as_deref(), Some("first"));
        assert_eq!(other.as_deref(), Some("other"));
        assert_eq!(runs.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_copy_that_arrives_mid_run_waits_for_the_answer() {
        let requests = Requests::<String>::default();
        let (claimed_tx, claimed_rx) = mpsc::channel();
        let (finish_tx, finish_rx) = mpsc::channel::<()>();
        let first = {
            let requests = requests.clone();
            std::thread::spawn(move || {
                tauri::async_runtime::block_on(requests.once("a", || async move {
                    claimed_tx.send(()).unwrap();
                    finish_rx.recv().unwrap();
                    "first".to_string()
                }))
            })
        };
        claimed_rx.recv().unwrap();
        let copy = {
            let requests = requests.clone();
            std::thread::spawn(move || {
                tauri::async_runtime::block_on(
                    requests.once("a", || async { panic!("a copy must not run") }),
                )
            })
        };
        requests.wait_for_a_copy("a");
        finish_tx.send(()).unwrap();

        assert_eq!(first.join().unwrap().as_deref(), Some("first"));
        assert_eq!(copy.join().unwrap().as_deref(), Some("first"));
    }

    #[test]
    fn answer_of_waits_for_the_first_answer_and_knows_no_other_id() {
        let requests = Requests::<String>::default();
        assert_eq!(
            tauri::async_runtime::block_on(requests.answer_of("a")),
            None
        );
        let (claimed_tx, claimed_rx) = mpsc::channel();
        let (finish_tx, finish_rx) = mpsc::channel::<()>();
        let first = {
            let requests = requests.clone();
            std::thread::spawn(move || {
                tauri::async_runtime::block_on(requests.once("a", || async move {
                    claimed_tx.send(()).unwrap();
                    finish_rx.recv().unwrap();
                    "first".to_string()
                }))
            })
        };
        claimed_rx.recv().unwrap();
        let asked = {
            let requests = requests.clone();
            std::thread::spawn(move || tauri::async_runtime::block_on(requests.answer_of("a")))
        };
        requests.wait_for_a_copy("a");
        finish_tx.send(()).unwrap();

        assert_eq!(first.join().unwrap().as_deref(), Some("first"));
        assert_eq!(asked.join().unwrap().as_deref(), Some("first"));
        assert_eq!(
            tauri::async_runtime::block_on(requests.answer_of("a")).as_deref(),
            Some("first")
        );
    }

    #[test]
    fn a_first_request_dropped_without_an_answer_frees_the_run_id() {
        let requests = Requests::<String>::default();
        let (claimed_tx, claimed_rx) = mpsc::channel();
        let first = {
            let requests = requests.clone();
            std::thread::spawn(move || {
                tauri::async_runtime::block_on(requests.once("a", || async move {
                    claimed_tx.send(()).unwrap();
                    panic!("the first request dies");
                    #[allow(unreachable_code)]
                    String::new()
                }))
            })
        };
        claimed_rx.recv().unwrap();
        assert!(first.join().is_err());

        let again = tauri::async_runtime::block_on(
            requests.once("a", || async { "second try".to_string() }),
        );
        assert_eq!(again.as_deref(), Some("second try"));
    }
}
