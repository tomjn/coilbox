import { useEffect, useState } from "react";
import { canSeedReplays } from "./archiveUploads";

/**
 * Whether whoever is signed in to this hub is a replay seeder, who may send
 * replays, analyses and tracks of matches they were not in. Asked only while
 * `ask` is true, and again when it changes, so a seeder who signs in is offered
 * them. False until the hub answers, and when it cannot be asked.
 */
export function useCanSeedReplays(hubUrl: string, ask: boolean): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    // A new hub or sign in starts at no, rather than keeping the last answer.
    setAllowed(false);
    if (!ask) return;
    let live = true;
    canSeedReplays(hubUrl)
      .then((yes) => live && setAllowed(yes))
      .catch(() => live && setAllowed(false));
    return () => {
      live = false;
    };
  }, [hubUrl, ask]);
  return allowed;
}
