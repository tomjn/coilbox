import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * A page that holds an edit back, to write it after a pause, registers here so
 * the edit is written when the app closes or reloads and not only when the
 * page unmounts. Closing the window or reloading never unmounts anything, and
 * WKWebView fires no `beforeunload`, so these are the signals it does give:
 *
 * - The window's close request. While a page holds the window, Rust keeps it
 *   open and hands the request to the page, which closes the window once the
 *   write has finished. See `src-tauri/src/before_exit.rs`.
 * - `pagehide`, which is how the page learns of a reload. Nothing waits for it,
 *   so the write is only started.
 * - The page turning hidden, which covers the same ground when `pagehide` does
 *   not fire.
 */

type Flusher = () => void | Promise<void>;

const flushers = new Set<Flusher>();
let detach: (() => void) | undefined;

/** Run every registered flusher and resolve once all have settled. One that
 *  fails does not stop the others. One that is added meanwhile is run too, such as that of a
 *  page which is left while it still has something to write. */
export async function flushBeforeExit(): Promise<void> {
  const run = new Set<Flusher>();
  for (;;) {
    const added = [...flushers].filter((flush) => !run.has(flush));
    if (added.length === 0) return;
    for (const flush of added) run.add(flush);
    await Promise.allSettled(added.map(async (flush) => flush()));
  }
}

function flushWithoutWaiting() {
  void flushBeforeExit();
}

function flushWhenHidden() {
  if (document.visibilityState === "hidden") flushWithoutWaiting();
}

/** Sent by Rust when the window is asked to close while this page holds it. */
const CLOSE_REQUESTED = "coilbox://before-exit";

let answering: Promise<unknown> | undefined;

/** Listen for the close request, once, and keep listening. A listener here
 *  does not hold the window, so it is safe to leave up. */
function answerCloseRequests(): Promise<unknown> {
  answering ??= listen(CLOSE_REQUESTED, async () => {
    await flushBeforeExit();
    await getCurrentWindow().destroy();
  });
  return answering;
}

function attach(): () => void {
  window.addEventListener("pagehide", flushWithoutWaiting);
  document.addEventListener("visibilitychange", flushWhenHidden);
  // While the hold is open Rust keeps the window, and hands its close request
  // to this page. The listener goes up first, so a hold always has an answer.
  const held = answerCloseRequests()
    .then(() => invoke<number>("before_exit_hold"))
    .catch((e) => {
      console.warn("beforeExit: could not hold the window", e);
      return undefined;
    });
  return () => {
    window.removeEventListener("pagehide", flushWithoutWaiting);
    document.removeEventListener("visibilitychange", flushWhenHidden);
    held
      .then((page) =>
        page === undefined
          ? undefined
          : invoke("before_exit_release", { page }),
      )
      .catch((e) =>
        console.warn("beforeExit: could not release the window", e),
      );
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
