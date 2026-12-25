/** What the author has chosen for the copies of the map beside it, in Map size on the Compile
 *  page (issue #6675). */

import { useMemo, useState } from "react";
import type { Extension, ExtensionWay } from "./bindings";
import { type Side, unitsOf } from "./resizeSides";

/** One of the two directions, as typed. */
export interface CopyChoice<S extends Side> {
  /** Null for no copy in this direction. */
  side: S | null;
  way: ExtensionWay;
  gap: string;
}

type Across = CopyChoice<"west" | "east">;
type Down = CopyChoice<"north" | "south">;

const FIRST_ACROSS: Across = { side: "east", way: "mirrored", gap: "" };
const FIRST_DOWN: Down = { side: null, way: "mirrored", gap: "" };

/** The gap as typed, or null where it does not read. Twice an even side and an odd gap would
 *  be an odd side. */
export function gapOf(text: string): number | null {
  const units = unitsOf(text);
  return units !== null && units >= 0 && units % 2 === 0 ? units : null;
}

/** The copy that a choice gives, or null for none. Undefined where its gap does not read. */
function copyOf<S extends Side>({ side, way, gap }: CopyChoice<S>) {
  if (side === null) return null;
  const units = gapOf(gap);
  return units === null ? undefined : { side, way, gap: units };
}

export function useMapExtend() {
  const [on, setOn] = useState(false);
  const [across, setAcross] = useState(FIRST_ACROSS);
  const [down, setDown] = useState(FIRST_DOWN);
  const extension = useMemo<Extension | null>(() => {
    const copies = { across: copyOf(across), down: copyOf(down) };
    if (copies.across === undefined || copies.down === undefined) return null;
    return copies.across || copies.down
      ? { across: copies.across, down: copies.down }
      : null;
  }, [across, down]);
  return {
    /** Whether the new ground is copies of the map, and not level. */
    on,
    setOn,
    across,
    setAcross,
    down,
    setDown,
    /** The copies, or null while there is none or a gap does not read. */
    extension,
    reset: () => {
      setOn(false);
      setAcross(FIRST_ACROSS);
      setDown(FIRST_DOWN);
    },
  };
}

export type MapExtend = ReturnType<typeof useMapExtend>;
