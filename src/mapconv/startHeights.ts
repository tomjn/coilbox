/**
 * The Min and Max height that a heightmap starts with when the author has typed none
 * (issue #6700). Left empty, `mapcompile` takes 0 and 1, which makes hills one elmo high.
 *
 * The lowest ground is at the sea, as on a blank map, and the highest is as far up as that of
 * generated land.
 */

import type { AdvancedCompileOpts } from "./pages/components/AdvancedOptions";

export const START_LOW = 0;
/** Generated land's Highest ground. */
export const START_HIGH = 400;

/** The heights that `next` starts with, if it has a heightmap that `from` has not. A height
 *  that is typed stays. */
export function startHeights(
  from: Pick<AdvancedCompileOpts, "heightmap">,
  next: Pick<AdvancedCompileOpts, "heightmap" | "minh" | "maxh">,
): Partial<Pick<AdvancedCompileOpts, "minh" | "maxh">> {
  if (!next.heightmap.trim() || next.heightmap === from.heightmap) return {};
  const low = next.minh.trim() === "" ? START_LOW : Number(next.minh);
  return {
    ...(next.minh.trim() === "" ? { minh: String(START_LOW) } : {}),
    ...(next.maxh.trim() === ""
      ? { maxh: String(low + START_HIGH - START_LOW) }
      : {}),
  };
}
