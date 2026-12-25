/** The No fog checkbox of Sky and light (issue #6547). */

import { useEffect, useRef } from "react";
import type { MapinfoRead } from "./bindings";
import {
  type MapinfoDraft,
  NUMBER_DEFAULTS,
  toMapinfoForm,
} from "./mapinfoForm";
import { NO_FOG } from "./taProject";

type Fog = Pick<MapinfoDraft, "fogStart" | "fogEnd">;

/** Whether the fog starts further off than the engine draws. */
export const clearOfFog = (fogStart?: number | null) => (fogStart ?? 0) >= 1;

/** The same of the form, over what the map's `file` says. */
export const hasNoFog = (draft: MapinfoDraft, file: MapinfoRead | null) =>
  clearOfFog(toMapinfoForm(draft).fogStart ?? file?.fogStart);

/** The fog the map has. An empty field would keep what the file says, and the next
 *  write puts no fog there, so none is empty. */
export function fogOf(draft: MapinfoDraft, file: MapinfoRead | null): Fog {
  const of = (key: keyof Fog) =>
    draft[key].trim() || String(file?.[key] ?? NUMBER_DEFAULTS[key]);
  return { fogStart: of("fogStart"), fogEnd: of("fogEnd") };
}

/**
 * Turns the fog of the map in `folder` off, and back to what it was. That is kept only
 * while the page is open. A map that had none gets the engine's own fog.
 */
export function useNoFog(
  draft: MapinfoDraft,
  file: MapinfoRead | null,
  folder: string,
  setDraft: (change: (draft: MapinfoDraft) => MapinfoDraft) => void,
): (on: boolean) => void {
  const before = useRef<Fog | null>(null);
  // The fog of another map is not this one's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    before.current = null;
  }, [folder]);
  return (on) => {
    const fog = on
      ? NO_FOG
      : (before.current ?? {
          fogStart: String(NUMBER_DEFAULTS.fogStart),
          fogEnd: String(NUMBER_DEFAULTS.fogEnd),
        });
    before.current = on ? fogOf(draft, file) : null;
    setDraft((now) => ({ ...now, ...fog }));
  };
}
