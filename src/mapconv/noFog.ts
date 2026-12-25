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

/** Whether the map has the fog that No fog sets, in the form or in its `file`. Any other
 *  is one that somebody typed, and hiding its fields would lose it. */
export function hasNoFog(
  draft: MapinfoDraft,
  file: MapinfoRead | null,
): boolean {
  const form = toMapinfoForm(draft);
  return (["fogStart", "fogEnd"] as const).every(
    (key) => (form[key] ?? file?.[key]) === Number(NO_FOG[key]),
  );
}

/** The fog the map has. An empty field would keep what the file says, and the next
 *  write puts no fog there, so none is empty. */
export function fogOf(draft: MapinfoDraft, file: MapinfoRead | null): Fog {
  const of = (key: keyof Fog) =>
    draft[key].trim() || String(file?.[key] ?? NUMBER_DEFAULTS[key]);
  return { fogStart: of("fogStart"), fogEnd: of("fogEnd") };
}

/**
 * `set` turns the fog of the map in `folder` off, and back to what it was. That is kept
 * only while the page is open. After that it is the fog in the map's file, or the
 * engine's own where that has none. `note` keeps the fog that something else is about to
 * turn off.
 */
export function useNoFog(
  draft: MapinfoDraft,
  file: MapinfoRead | null,
  folder: string,
  setDraft: (change: (draft: MapinfoDraft) => MapinfoDraft) => void,
): { set: (on: boolean) => void; note: () => void } {
  const before = useRef<Fog | null>(null);
  // The fog of another map is not this one's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    before.current = null;
  }, [folder]);
  const note = () => {
    if (!hasNoFog(draft, file)) before.current = fogOf(draft, file);
  };
  const set = (on: boolean) => {
    const blank = { ...draft, fogStart: "", fogEnd: "" };
    const inFile = hasNoFog(blank, file) ? null : file;
    const fog = on ? NO_FOG : (before.current ?? fogOf(blank, inFile));
    if (on) note();
    else before.current = null;
    setDraft((now) => ({ ...now, ...fog }));
  };
  return { set, note };
}
