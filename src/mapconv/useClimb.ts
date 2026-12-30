/**
 * How steep a ramp between two decks may be (issue #7467), so that the slowest tank of the
 * game that a map is measured with gets up it.
 */

import { useMemo } from "react";
import { useUnitDefs } from "@/workshop/config";
import { usePlayabilityGame } from "./pages/components/usePlayabilityGame";
import { type MoveClassSpec, moveClassSpecs } from "./playability";

/** As steep as Weather makes the foot of a slope, which a tank with the engine's default
 *  `maxSlope` climbs. In degrees. */
export const FIRST_CLIMB = 22;
/** What a ramp stays under the steepest that a unit climbs, as its heights are rounded. */
const SPARE = 0.5;

/** In degrees, for the tanks of a game, or for all that drives and walks where it has none. */
export function climbOf(classes: readonly MoveClassSpec[]): number {
  const all = classes.filter(({ maxSlope }) => maxSlope);
  const tanks = all.filter(({ kind }) => kind === "tank");
  const slopes = (tanks.length > 0 ? tanks : all).map(
    // The engine climbs half as steep again as a class says.
    ({ maxSlope }) => 1.5 * (maxSlope ?? 0) - SPARE,
  );
  return Math.min(FIRST_CLIMB, ...slopes.filter((slope) => slope > 0));
}

/** The units of the game are read once `on`, and `isReading` until that is over. Where they cannot
 *  be read it stays {@link FIRST_CLIMB}. */
export function useClimb(
  game: { name: string; onChange: (next: (prev: string) => string) => void },
  on: boolean,
): { climb: number; isReading: boolean } {
  const chosen = usePlayabilityGame(game.name, game.onChange);
  const archive = chosen.game?.primaryArchive.name;
  const wanted = on ? archive : undefined;
  const { defs, defsFor, status } = useUnitDefs(
    chosen.selected?.enginePath,
    chosen.selected?.rootPath,
    wanted,
  );
  const climb = useMemo(
    () =>
      defs && defsFor === archive
        ? climbOf(moveClassSpecs(defs.moveDefs))
        : FIRST_CLIMB,
    [defs, defsFor, archive],
  );
  // The status is of the last game in the render that asks for another.
  const isAsked =
    wanted !== undefined &&
    !!chosen.selected?.enginePath &&
    !!chosen.selected.rootPath;
  const isOver =
    status === "error" || (status === "ready" && defsFor === wanted);
  // Which games there are has to be read before that.
  const isScanning = on && chosen.scan.loading;
  return { climb, isReading: isScanning || (isAsked && !isOver) };
}
