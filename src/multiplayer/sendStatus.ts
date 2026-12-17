/**
 * The one way a status goes to a lobby server, so that a page on its way out
 * sends none (issue #6223).
 *
 * On a reload the old page sees its launch refused and reads that as the game
 * ending. A "not in game" from it, followed by the new page's "in game", reads
 * to everybody else as a new match, and their engines start.
 */

import { mpSetStatus } from "./bindings";

let leaving = false;
const listeners = new Set<() => void>();

function leave() {
  leaving = true;
}

/**
 * The page is staying after all. `pageshow` says so for a hidden page. Nothing
 * says so for a cancelled unload, so a click or a key press is taken to.
 */
function stay() {
  if (!leaving) return;
  leaving = false;
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", leave);
  window.addEventListener("pagehide", leave);
  for (const type of ["pageshow", "pointerdown", "keydown"]) {
    window.addEventListener(type, stay, true);
  }
}

/** Call `listener` when a page that looked to be leaving turns out to stay. */
export function onPageStayed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Send `MYSTATUS`, unless the page is unloading. */
export function sendStatus(args: {
  serverKey: string;
  ingame: boolean;
  away: boolean;
}): void {
  if (leaving) return;
  mpSetStatus(args).catch((e) =>
    console.warn("multiplayer: MYSTATUS failed", e),
  );
}
