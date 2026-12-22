import { useEffect, useState } from "react";
import { contentLaunchers, type Launcher } from "../content/bindings";

/** What the last look found, so coming back to the page draws the cards at once. */
let lastFound: readonly Launcher[] = [];

/** The look still out, which everything on the page that asks together shares. */
let looking: Promise<readonly Launcher[]> | null = null;

/** For tests, which share the module between cases. */
export function forgetLaunchers(): void {
  lastFound = [];
  looking = null;
}

function look(): Promise<readonly Launcher[]> {
  looking ??= contentLaunchers(undefined)
    .then(({ launchers }) => {
      lastFound = launchers;
      return lastFound;
    })
    .catch((e) => {
      console.warn("Could not look for game launchers", e);
      return lastFound;
    })
    .finally(() => {
      looking = null;
    });
  return looking;
}

const NONE: readonly Launcher[] = [];

/**
 * The BAR and Zero-K launchers installed, looked for each time the page opens.
 * None, and no look, while `enabled` is false.
 */
export function useInstalledLaunchers(enabled = true): readonly Launcher[] {
  const [found, setFound] = useState(lastFound);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    look().then((launchers) => {
      if (current) setFound(launchers);
    });
    return () => {
      current = false;
    };
  }, [enabled]);
  return enabled ? found : NONE;
}
