//! Which tracks the replay page has open, so the disk budget keeps them (#3964).
//!
//! Reading a track's header opens it and `content_replay_track_close` closes it.
//! Opens are counted. A view that goes away closes only once its header has
//! arrived, which can be after the next view of the same track has opened it,
//! and that close must not release the track under the new view.
//!
//! A page that is reloaded never closes what it had open, so a page load
//! forgets everything. The app has one window.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};

/// The open tracks. Cloning it gives another handle on the same record.
#[derive(Clone, Default)]
pub struct OpenTracks(Arc<Mutex<HashMap<String, usize>>>);

impl OpenTracks {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, usize>> {
        // Every change is one map operation, so a panic leaves it whole.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn open(&self, game_id: &str) {
        *self.lock().entry(game_id.to_string()).or_default() += 1;
    }

    /// Undo one [`open`](Self::open). A track that is not open is left alone.
    pub fn close(&self, game_id: &str) {
        let mut open = self.lock();
        if let Some(count) = open.get_mut(game_id) {
            *count -= 1;
            if *count == 0 {
                open.remove(game_id);
            }
        }
    }

    pub fn forget_all(&self) {
        self.lock().clear();
    }

    /// The game ids to hand the budget as in use.
    pub fn ids(&self) -> HashSet<String> {
        self.lock().keys().cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_track_stays_open_until_every_open_is_closed() {
        let open = OpenTracks::default();
        open.open("a");
        open.open("a");
        open.close("a");
        assert!(open.ids().contains("a"));
        open.close("a");
        assert!(open.ids().is_empty());
    }

    #[test]
    fn closing_a_track_that_is_not_open_does_nothing() {
        let open = OpenTracks::default();
        open.close("a");
        open.open("a");
        assert!(open.ids().contains("a"));
    }

    #[test]
    fn a_page_load_forgets_every_open_track() {
        let open = OpenTracks::default();
        open.open("a");
        open.open("b");
        open.forget_all();
        assert!(open.ids().is_empty());
    }
}
