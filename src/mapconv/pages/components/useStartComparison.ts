/**
 * How the start positions compare (issue #7424), and which one the author chose in the
 * table. The Compile page holds it, so the table and the 3D view show the same answer.
 *
 * It measures the project and not the compiled map, before a compile and after one, so
 * the figures belong to the ground on the 3D view.
 */

import { useEffect, useMemo, useState } from "react";

import { errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { useHeatmapSceneLayer } from "@/lib/useHeatmapLayer";
import { useUnitDefs } from "@/workshop/config";
import { insideBox } from "../../boxEdits";
import type { MapPoint, MetalSpot, StartBox } from "../../mapDoc";
import {
  buildingSpecs,
  type Heights,
  moveClassSpecs,
  sentHeights,
} from "../../playability";
import { compareOffThread } from "../../playabilityJobs";
import {
  type Comparison,
  type GameMeasures,
  gameMeasures,
} from "../../startComparison";
import { paintLand } from "../../terrainLayers";
import type { GameChoice } from "./PlayabilityPanel";
import { usePlayabilityGame } from "./usePlayabilityGame";

/** An answer, with what it was worked out from. */
interface Measured extends Comparison {
  game: string;
  measures: GameMeasures & { building: string | null };
  spots: MetalSpot[];
}

export function useStartComparison({
  handle,
  heights,
  starts,
  boxes,
  spots,
  extractorRadius,
  game: choice,
  wanted,
}: {
  handle: MapScene3D | null;
  heights: Heights | null;
  /** In elmos. */
  starts: MapPoint[];
  boxes: StartBox[];
  spots: MetalSpot[];
  extractorRadius: number;
  game: GameChoice;
  /** Whether the table is on screen. */
  wanted: boolean;
}) {
  const { selected, game } = usePlayabilityGame(choice.name, choice.onChange);
  const needed = wanted && starts.length > 1;
  const archive = needed ? game?.primaryArchive.name : undefined;
  const defs = useUnitDefs(selected?.enginePath, selected?.rootPath, archive);
  const units =
    archive && defs.defs && defs.defsFor === archive ? defs.defs : null;
  const measures = useMemo(
    () =>
      units && {
        ...gameMeasures(units.units, moveClassSpecs(units.moveDefs)),
        building: buildingSpecs(units.units).at(0) ?? null,
      },
    [units],
  );

  // By value, because an edit of anything else on the map makes these lists again.
  const placesKey = JSON.stringify({
    starts: starts.map(({ x, z }) => ({ x, z })),
    sides: starts.map((start) => {
      const side = boxes.findIndex((box) => insideBox(box, start));
      return side < 0 ? null : side;
    }),
    spots: spots.map(({ x, z, metal }) => ({ x, z, metal })),
  });
  const gameName = choice.name;
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!needed || !heights || !measures) return;
    const abort = new AbortController();
    const places = JSON.parse(placesKey);
    setMeasuring(true);
    compareOffThread(
      {
        ...measures,
        ...places,
        heights: sentHeights(heights),
        extractorRadius,
      },
      abort.signal,
    )
      .then((result) => {
        if (abort.signal.aborted) return;
        setError(null);
        setMeasured({
          ...result,
          game: gameName,
          measures: { ...measures, building: measures.building?.name ?? null },
          spots: places.spots,
        });
      })
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        setMeasured(null);
        setError(errorText(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setMeasuring(false);
      });
    return () => abort.abort();
  }, [needed, heights, measures, placesKey, extractorRadius, gameName]);

  // The last figures stay until the new ones are there, unless they are of other starts
  // or of another game.
  const shown =
    needed &&
    measured?.game === gameName &&
    measured.starts.length === starts.length
      ? measured
      : null;

  const [picked, setPicked] = useState<number | null>(null);
  const chosen =
    shown && picked !== null && shown.starts[picked] ? picked : null;
  const layer = useHeatmapSceneLayer(handle, { onWater: true });
  useEffect(() => {
    if (!layer) return;
    if (!shown || chosen === null) {
      layer.drawPixels(null, 0, 0);
      return;
    }
    const { owner, cellsX, cellsZ } = shown;
    const { rgba, width, height } = paintLand(owner, chosen, cellsX, cellsZ);
    layer.drawPixels(rgba, width, height);
  }, [layer, shown, chosen]);
  /** The metal spots of the chosen start. */
  const chosenSpots = useMemo(
    () =>
      shown && chosen !== null
        ? shown.starts[chosen].spots.map((i) => shown.spots[i])
        : null,
    [shown, chosen],
  );

  return {
    /** Whether there is anything to compare. */
    needed,
    shown,
    /** Whether `shown` is not of the map as it is now. */
    stale: measuring || !heights,
    /** The panel above the table says what is wrong with the heights or the units. */
    reading: !!heights && defs.status !== "error" && !!game,
    error,
    chosen,
    choose: setPicked,
    chosenSpots,
  };
}

export type StartComparison = ReturnType<typeof useStartComparison>;
