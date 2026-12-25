/** What the author has chosen for a copy of the map beside it, in Map size on the Compile
 *  page (issue #6675). */

import { useMemo, useState } from "react";
import type { Extension, ExtensionWay } from "./bindings";
import { type Side, unitsOf } from "./resizeSides";

export function useMapExtend() {
  const [on, setOn] = useState(false);
  const [side, setSide] = useState<Side>("east");
  const [way, setWay] = useState<ExtensionWay>("mirrored");
  const [gapText, setGap] = useState("");
  const units = unitsOf(gapText);
  // Twice an even side and an odd gap would be an odd side.
  const gap = units !== null && units >= 0 && units % 2 === 0 ? units : null;
  const extension = useMemo<Extension | null>(
    () => (gap === null ? null : { side, way, gap }),
    [side, way, gap],
  );
  return {
    /** Whether the new ground is a copy of the map, and not level. */
    on,
    setOn,
    side,
    setSide,
    way,
    setWay,
    gapText,
    setGap,
    /** The copy, or null while the gap does not read. */
    extension,
    reset: () => {
      setOn(false);
      setSide("east");
      setWay("mirrored");
      setGap("");
    },
  };
}

export type MapExtend = ReturnType<typeof useMapExtend>;
