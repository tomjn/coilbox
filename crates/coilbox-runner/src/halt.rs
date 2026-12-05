//! Stopping work part way: a signal stops the runner, and a lapsed lease stops
//! one claim.

use std::sync::Arc;

use tokio::sync::watch;

/// Why work stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// SIGINT or SIGTERM. The runner is shutting down.
    Signal,
    /// The hub said the claim has lapsed.
    Lapsed,
}

/// A flag any task can raise once and any task can wait on.
#[derive(Clone)]
pub struct Halt {
    tx: Arc<watch::Sender<Option<Why>>>,
}

impl Default for Halt {
    fn default() -> Self {
        Self::new()
    }
}

impl Halt {
    pub fn new() -> Self {
        Self {
            tx: Arc::new(watch::channel(None).0),
        }
    }

    /// Raise it. The first reason given stands.
    pub fn raise(&self, why: Why) {
        self.tx.send_if_modified(|now| {
            if now.is_none() {
                *now = Some(why);
                true
            } else {
                false
            }
        });
    }

    pub fn why(&self) -> Option<Why> {
        *self.tx.borrow()
    }

    /// Wait until it is raised.
    pub async fn raised(&self) -> Why {
        let mut rx = self.tx.subscribe();
        loop {
            if let Some(why) = *rx.borrow_and_update() {
                return why;
            }
            if rx.changed().await.is_err() {
                std::future::pending::<()>().await;
            }
        }
    }

    /// A halt for one claim, raised when this one is. Drop the handle when the
    /// claim ends.
    pub fn child(&self) -> (Halt, tokio::task::JoinHandle<()>) {
        let child = Halt::new();
        let parent = self.clone();
        let raised = child.clone();
        let forward = tokio::spawn(async move {
            let why = parent.raised().await;
            raised.raise(why);
        });
        (child, forward)
    }
}

/// Wait up to `wait`, or less if `halt` is raised. Answers why it stopped
/// early.
pub async fn sleep(halt: &Halt, wait: std::time::Duration) -> Option<Why> {
    tokio::select! {
        why = halt.raised() => Some(why),
        () = tokio::time::sleep(wait) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn the_first_reason_stands_and_a_child_hears_its_parent() {
        let parent = Halt::new();
        let (child, forward) = parent.child();
        assert_eq!(child.why(), None);
        parent.raise(Why::Signal);
        parent.raise(Why::Lapsed);
        assert_eq!(parent.why(), Some(Why::Signal));
        assert_eq!(child.raised().await, Why::Signal);
        forward.await.unwrap();
    }

    #[tokio::test]
    async fn a_sleep_ends_early_when_raised() {
        let halt = Halt::new();
        assert_eq!(sleep(&halt, Duration::from_millis(1)).await, None);
        let raiser = halt.clone();
        tokio::spawn(async move { raiser.raise(Why::Lapsed) });
        assert_eq!(
            sleep(&halt, Duration::from_secs(600)).await,
            Some(Why::Lapsed)
        );
    }
}
