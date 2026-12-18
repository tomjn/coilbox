/**
 * Whether a briefing's voiceover draws its captions, remembered between visits.
 *
 * A player who turns captions off wants them off in every campaign, so the
 * choice goes to `localStorage` under one key, as `useStoredHighlightMe` does.
 */

import { useState } from "react";

const KEY = "coilbox.campaign.captions";

/** On when nothing valid is stored. */
export const DEFAULT_CAPTIONS = true;

/** Parse a stored value, falling back to the default for anything else. */
export function storedCaptions(raw: string | null): boolean {
  return raw === "false" ? false : DEFAULT_CAPTIONS;
}

/** The remembered choice, and a setter that remembers the answer. */
export function useStoredCaptions(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => {
    try {
      return storedCaptions(localStorage.getItem(KEY));
    } catch {
      // Storage unavailable (private mode or quota). The choice still applies
      // for the session.
      return DEFAULT_CAPTIONS;
    }
  });

  return [
    on,
    (next) => {
      setOn(next);
      try {
        localStorage.setItem(KEY, String(next));
      } catch {}
    },
  ];
}
