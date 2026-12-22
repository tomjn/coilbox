import { useEffect, useState } from "react";
import { contentLaunchers, type Launcher } from "../content/bindings";

/** What the last look found, so coming back to the page draws the cards at once. */
let lastFound: readonly Launcher[] = [];

/** For tests, which share the module between cases. */
export function forgetLaunchers(): void {
  lastFound = [];
}

/** The BAR and Zero-K launchers installed, looked for each time the page opens. */
export function useInstalledLaunchers(): readonly Launcher[] {
  const [found, setFound] = useState(lastFound);
  useEffect(() => {
    let current = true;
    contentLaunchers(undefined)
      .then(({ launchers }) => {
        lastFound = launchers;
        if (current) setFound(launchers);
      })
      .catch((e) => console.warn("Could not look for game launchers", e));
    return () => {
      current = false;
    };
  }, []);
  return found;
}
