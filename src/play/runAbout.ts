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

/** Drop the record when it is this run's, and leave any other run's alone. */
export function forgetRunRecord(runId: string): void {
  if (runRecordOf(runId)) sessionStorage.removeItem(KEY);
}
