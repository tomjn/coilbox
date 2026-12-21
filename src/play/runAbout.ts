/**
 * What the run that is up is and where it came from, for the topbar, and the
 * copy of it that survives the page reloading (issue #6210).
 */

import type { RunKind } from "./PlayProvider";

/** What a run is, for the topbar. */
export interface RunAbout {
  /** The address of the screen that launched it, without the `#`. */
  screen: string;
  /** The game to name, never a mutator coilbox wrote over it. */
  game?: string;
  map?: string;
  /** The mission's title. Only a campaign launch sets it. */
  title?: string;
  /**
   * The battle it was launched from. Absent for a matchmaking match. `hosted`
   * is set when this player runs the match, so their status says they are in a
   * game while the engine is up (issue #6223).
   */
  battle?: { serverKey: string; id: number; hosted?: boolean };
}

export interface RunRecord {
  runId: string;
  kind: RunKind;
  relayed: boolean;
  about: RunAbout;
}

/** The address of the screen on show. The router is a `HashRouter`, so it is
 *  the hash. A launch button reads this as it is pressed, because the player
 *  can open another page while the launch is being prepared. */
export function currentScreen(): string {
  return window.location.hash.slice(1) || "/";
}

/**
 * `sessionStorage` lasts as long as the window, and so does Rust's list of runs.
 * A failure to read or write it only loses the record.
 *
 * Nothing deletes it. A record is read back only for a run id Rust still lists,
 * so one left behind is never read. Deleting it when the launch promise settled
 * lost it on every reload: the webview drops the launch's request as the page
 * goes, Tauri sends it again, Rust refuses the second copy, and the old page saw
 * that as the game ending.
 */
const KEY = "coilbox.play.run";

export function keepRunRecord(record: RunRecord): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(record));
  } catch (e) {
    console.warn("play: could not keep the run's record", e);
  }
}

/** The kept record, when it is this run's. */
export function runRecordOf(runId: string): RunRecord | null {
  try {
    const record: RunRecord | null = JSON.parse(
      sessionStorage.getItem(KEY) ?? "null",
    );
    return record?.runId === runId ? record : null;
  } catch {
    return null;
  }
}
