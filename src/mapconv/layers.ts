import { useSetting } from "@picoframe/frame";
import { useMemo } from "react";

/** The layers the Compile page's 3D view can show. Later layers join this. */
export type LayerId =
  | "metal"
  | "features"
  | "points"
  | "slope"
  | "passable"
  | "typemap"
  | "grass"
  | "protected";

const NONE: string[] = [];

/**
 * Which layers the author has switched on, kept in the frame settings store so
 * the choice survives a restart. It is the choice alone: a layer with nothing to
 * show stays off however it is set, and comes back on when it has something.
 */
export function useCompileLayers(): [
  ReadonlySet<string>,
  (id: LayerId, on: boolean) => void,
] {
  const [saved, setSaved] = useSetting<string[]>(
    "mapconv.compile.layers",
    NONE,
  );
  const on = useMemo(() => new Set(saved), [saved]);
  const toggle = (id: LayerId, next: boolean) => {
    const rest = saved.filter((x) => x !== id);
    setSaved(next ? [...rest, id] : rest);
  };
  return [on, toggle];
}
