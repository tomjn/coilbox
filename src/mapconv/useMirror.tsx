/**
 * What the placing tools read to put a matching copy on the other side
 * (issue #6072): the map's symmetry, and whether the author wants what they
 * place mirrored.
 *
 * The Compile page provides the symmetry from the map document and the map's
 * size. The switch is the author's own choice and is kept in the frame settings
 * store, so it survives a restart and applies to every project.
 */

import { useSetting } from "@picoframe/frame";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Symmetry } from "./symmetry";

interface MirrorContext {
  symmetry: Symmetry;
  worldWidth: number;
  worldHeight: number;
}

const NO_MIRROR: MirrorContext = {
  symmetry: "none",
  worldWidth: 0,
  worldHeight: 0,
};

const Context = createContext<MirrorContext>(NO_MIRROR);

/** The setting the "Mirror what I place" switch is saved in. */
export const MIRROR_SETTING = "mapconv.compile.mirror";

/**
 * Gives the tools below it the map's symmetry. `symmetry` is the kind to apply:
 * `none` when the saved kind needs a square map and this one is not.
 */
export function MirrorProvider({
  symmetry,
  worldWidth,
  worldHeight,
  children,
}: MirrorContext & { children: ReactNode }) {
  const value = useMemo(
    () => ({ symmetry, worldWidth, worldHeight }),
    [symmetry, worldWidth, worldHeight],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export interface UseMirror extends MirrorContext {
  /** Whether what the author places also gets its copies. On until turned off.
   *  It says nothing about whether the map has a symmetry. */
  mirror: boolean;
  setMirror: (on: boolean) => void;
}

/**
 * The map's symmetry and the "Mirror what I place" switch. A tool puts copies
 * where `mirrored` (`symmetry.ts`) says when `mirror` is on, using the size
 * given here.
 */
export function useMirror(): UseMirror {
  const context = useContext(Context);
  const [mirror, setMirror] = useSetting<boolean>(MIRROR_SETTING, true);
  return { ...context, mirror, setMirror };
}
