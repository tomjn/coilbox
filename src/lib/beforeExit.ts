import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * A page that holds an edit back, to write it after a pause, registers here so
 * the edit is written when the app closes or reloads and not only when the
 * page unmounts. Closing the window or reloading never unmounts anything, and
 * WKWebView fires no `beforeunload`, so these are the signals it does give:
 *
 * - The window's close request, which Tauri hands to the page and waits on, so
 *   the write can finish before the window goes.
 * - `pagehide`, which is how the page learns of a reload. Nothing waits for it,
 *   so the write is only started.
 * - The page turning hidden, which covers the same ground when `pagehide` does
 *   not fire.
 */

type Flusher = () => void | Promise<void>;

const flushers = new Set<Flusher>();
let detach: (() => void) | undefined;

/** Run every registered flusher and resolve once all have settled. One that
 *  fails does not stop the others. */
export async function flushBeforeExit(): Promise<void> {
  await Promise.allSettled([...flushers].map(async (flush) => flush()));
}

function flushWithoutWaiting() {
  void flushBeforeExit();
}

function flushWhenHidden() {
  if (document.visibilityState === "hidden") flushWithoutWaiting();
}

function attach(): () => void {
  window.addEventListener("pagehide", flushWithoutWaiting);
  document.addEventListener("visibilitychange", flushWhenHidden);
  // Listening for the close request makes Tauri hold the window open until the
  // handler returns, and then close it, so this is only up while something is
  // registered.
  let closeListener: Promise<() => void> | undefined;
  try {
    closeListener = getCurrentWindow().onCloseRequested(async () => {
      await flushBeforeExit();
    });
  } catch {
    // Not running in Tauri, as in a test.
  }
  return () => {
    window.removeEventListener("pagehide", flushWithoutWaiting);
    document.removeEventListener("visibilitychange", flushWhenHidden);
    closeListener
      ?.then((unlisten) => unlisten())
      .catch((e) => console.warn("beforeExit: could not stop listening", e));
  };
}

/** Run `flush` when the app is about to close or reload, until the returned
 *  function is called. For a page's effect, which returns it as cleanup. */
export function onBeforeExit(flush: Flusher): () => void {
  if (flushers.size === 0) detach = attach();
  flushers.add(flush);
  return () => {
    flushers.delete(flush);
    if (flushers.size === 0) {
      detach?.();
      detach = undefined;
    }
  };
}
