//! Keeps the window open while a page writes an edit it was holding back
//! (issue #6263). See `src/lib/beforeExit.ts` for the page's side.
//!
//! A page holds the window while it has an edit waiting, and releases it once
//! the edit is written. A close request while it is held goes to the page as
//! [`EVENT`], and the page closes the window itself once the edit is written.
//!
//! This lives here rather than in the page's own close listener because Tauri
//! keeps a page's listeners after a reload. A stale close listener made Tauri
//! hold every close for a page that no longer existed, so the window could not
//! be closed. Here, a page load drops every hold, so only the page on screen
//! can keep the window open.

use std::sync::Mutex;

use tauri::{webview::PageLoadEvent, Emitter, State, Webview, Window, WindowEvent};

/// Sent to the page when the window is asked to close while a page holds it.
pub const EVENT: &str = "coilbox://before-exit";

/// The holds the page on screen has open. Each page load starts a new
/// generation, so a release the old page sends late is ignored rather than
/// taken off the new page's count.
#[derive(Default)]
pub struct Holds(Mutex<Count>);

#[derive(Default)]
struct Count {
    page: u64,
    open: usize,
}

impl Holds {
    fn count(&self) -> std::sync::MutexGuard<'_, Count> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Returns the page the hold belongs to, for its release.
    fn hold(&self) -> u64 {
        let mut count = self.count();
        count.open += 1;
        count.page
    }

    fn release(&self, page: u64) {
        let mut count = self.count();
        if count.page == page {
            count.open = count.open.saturating_sub(1);
        }
    }

    fn new_page(&self) {
        let mut count = self.count();
        count.page += 1;
        count.open = 0;
    }

    fn held(&self) -> bool {
        self.count().open > 0
    }
}

#[tauri::command]
pub fn before_exit_hold(holds: State<'_, Holds>) -> u64 {
    holds.hold()
}

#[tauri::command]
pub fn before_exit_release(holds: State<'_, Holds>, page: u64) {
    holds.release(page);
}

/// A new page is loading, so nothing the old one held can be written now.
pub fn on_page_load<R: tauri::Runtime>(webview: &Webview<R>, event: PageLoadEvent) {
    use tauri::Manager;
    if event == PageLoadEvent::Started {
        webview.state::<Holds>().new_page();
    }
}

pub fn on_window_event<R: tauri::Runtime>(window: &Window<R>, event: &WindowEvent) {
    use tauri::Manager;
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if !window.state::<Holds>().held() {
        return;
    }
    api.prevent_close();
    if let Err(e) = window.emit_to(window.label(), EVENT, ()) {
        eprintln!("coilbox: could not ask the page to write before closing: {e}");
        if let Err(e) = window.destroy() {
            eprintln!("coilbox: could not close the window: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_load_drops_a_hold_the_old_page_never_released() {
        let holds = Holds::default();
        holds.hold();
        assert!(holds.held());

        holds.new_page();
        assert!(!holds.held());
    }

    #[test]
    fn a_late_release_from_the_old_page_leaves_the_new_page_s_hold() {
        let holds = Holds::default();
        let old = holds.hold();
        holds.new_page();
        holds.hold();

        holds.release(old);
        assert!(holds.held());
    }

    #[test]
    fn the_window_stays_held_until_every_hold_is_released() {
        let holds = Holds::default();
        let page = holds.hold();
        holds.hold();
        holds.release(page);
        assert!(holds.held());
        holds.release(page);
        assert!(!holds.held());
        holds.release(page);
        assert!(!holds.held());
    }
}
