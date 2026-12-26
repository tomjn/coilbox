/**
 * The ground a blueprint's terrain steps leave, on the scene and for everything
 * that stands on it (issue #4794).
 *
 * One hook for both grounds the editor draws on. It owns a {@link Relief},
 * works it out again when the steps, the place or the buildings change, draws
 * the changed corners on the scene's ground, draws each step's outline and
 * slope edge, and hands back what the models and the verdicts read: pass
 * `relief` and `version` to `useScenarioUnits` in the ground's description.
 *
 * Switched off (the game's terrain switch, issue #4792) the ground is left as
 * it is and the steps are not drawn (issue #4814).
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  buildingFootprints,
  footprintMarks,
  type Rect,
} from "@/blueprint/footprint";
import type { BlueprintBuilding, TerrainStep } from "@/blueprint/model";
import type { LayoutPlacement, StepResult } from "@/blueprint/terraform";
import type { MapScene3D } from "@/lib/mapScene";
import type { Point } from "./geometry";
import {
  drawRelief,
  EASE_MS,
  easeRelief,
  type HeightRange,
} from "./reliefSurface";
import {
  createTerrainLayer,
  type TerrainLayer,
  terrainMarks,
} from "./terrainLayer";
import { type CornerSource, Relief, type ReliefChange } from "./terrainRelief";

/** Where each building of a layout stands on the map, in order, which is what a
 *  step needs to know which buildings it stops at. */
export function layoutRects(
  buildings: readonly BlueprintBuilding[],
  at: Point,
  units: Parameters<typeof buildingFootprints>[0],
): Rect[] {
  const placed = buildings.map((building, index) => ({
    key: String(index),
    def: building.def,
    facing: building.facing,
    pos: { x: at.x + building.offset.x, z: at.z + building.offset.z },
  }));
  return footprintMarks(placed, buildingFootprints(units)).map(
    (mark) => mark.rect,
  );
}

/** What the hook gives back. */
export interface TerrainRelief {
  /** Null until there is ground to work on. */
  relief: Relief | null;
  /** Changes whenever the heights did, so a reader of them knows. */
  version: number;
  /** What each step did, by its index in the blueprint's `terrain`. Empty when
   *  switched off. */
  results: StepResult[];
  /** The estimate for every step, empty when switched off. */
  metal: number;
}

const NONE: StepResult[] = [];
const NO_STEPS: readonly TerrainStep[] = [];

export function useTerrainRelief({
  handle,
  source,
  range,
  steps,
  placement,
  footprints,
  enabled,
  selected,
  watching,
  reduceMotion,
}: {
  handle: MapScene3D | null;
  /** The ground before any step, or null when it is not read yet. */
  source: CornerSource | null;
  /** The heights the ground's displacement texture stands for. */
  range: HeightRange;
  /** The steps on the ground. While a build order is watched the caller passes
   *  only the ones reached so far. */
  steps: readonly TerrainStep[];
  placement: LayoutPlacement;
  /** `layoutRects`. */
  footprints: readonly Rect[];
  /** The game's terrain switch. False draws the steps and leaves the ground. */
  enabled: boolean;
  /** The step to highlight, by its index in `steps`. */
  selected: number | null;
  /** Whether a build order is being watched, when a change to the steps eases
   *  the ground to its new height (issue #4794). Required, so a caller cannot
   *  lose it unnoticed (issue #6855). */
  watching: boolean;
  reduceMotion: boolean;
}): TerrainRelief {
  const relief = useMemo(() => (source ? new Relief(source) : null), [source]);

  const [applied, setApplied] = useState<{
    relief: Relief;
    version: number;
    change: ReliefChange;
    results: StepResult[];
    metal: number;
    animate: boolean;
  } | null>(null);

  const live = enabled ? steps : NO_STEPS;

  // Compared by what they say, so a caller that builds them afresh each render
  // does not work the ground out again each render.
  const placementKey = JSON.stringify(placement);
  const footprintsKey = JSON.stringify(footprints);
  const latest = useRef({ placement, footprints });
  latest.current = { placement, footprints };

  const wasWatching = useRef(false);
  // A layout effect, so the heights are worked out before the frame is painted
  // and nothing reads ground a step behind the one on screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys stand for the placement and the footprints, which are read through the ref
  useLayoutEffect(() => {
    if (!relief) return;
    const change = relief.update(
      live,
      latest.current.placement,
      latest.current.footprints,
    );
    setApplied({
      relief,
      version: relief.version,
      change,
      results: relief.results,
      metal: relief.metal,
      // Eased only once a build order is already being watched, so starting to
      // watch is not a slow fall back to bare ground.
      animate: watching && wasWatching.current && !reduceMotion,
    });
    wasWatching.current = watching;
  }, [relief, live, placementKey, footprintsKey, watching, reduceMotion]);

  const current = applied && applied.relief === relief ? applied : null;

  const layerRef = useRef<TerrainLayer | null>(null);

  // The ground itself, written into the scene's displacement texture.
  const drawnOn = useRef<MapScene3D | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!handle || !relief || !current) return;
    stop.current?.();
    stop.current = null;
    // A scene that has just been built has the map's own ground on it, so all of
    // the relief is written, not what the last step changed.
    const fresh = drawnOn.current !== handle;
    drawnOn.current = handle;
    const change: ReliefChange = fresh
      ? {
          rect: { c0: 0, r0: 0, c1: relief.width - 1, r1: relief.height - 1 },
          before: null,
        }
      : current.change;
    if (current.animate && !fresh) {
      stop.current = easeRelief(handle, relief, change, range, EASE_MS, (lag) =>
        layerRef.current?.follow(lag),
      );
    } else {
      drawRelief(handle, relief, change, range);
    }
  }, [handle, relief, current, range]);
  useEffect(
    () => () => {
      stop.current?.();
      stop.current = null;
    },
    [],
  );

  // The outlines and slope edges.
  const [layer, setLayer] = useState<TerrainLayer | null>(null);
  const reliefRef = useRef(relief);
  reliefRef.current = relief;
  const world = relief
    ? {
        width: (relief.width - 1) * 8,
        height: (relief.height - 1) * 8,
      }
    : null;
  const worldWidth = world?.width ?? 0;
  const worldHeight = world?.height ?? 0;
  useEffect(() => {
    if (!handle || worldWidth <= 0) return;
    const built = createTerrainLayer({
      handle,
      worldWidth,
      worldHeight,
      relief: () => reliefRef.current,
    });
    layerRef.current = built;
    setLayer(built);
    return () => {
      layerRef.current = null;
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle, worldWidth, worldHeight]);

  // Nothing at all when the game's terrain switch is off (issue #4814).
  const marks = useMemo(
    () => terrainMarks(live, placement, current?.results ?? NONE),
    [live, placement, current],
  );
  // Drawn after the ground it lies on, which is why `current` is a dependency.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `current` is the signal that the ground under the lines moved
  useEffect(() => {
    layer?.draw(marks, selected);
  }, [layer, marks, selected, enabled, current]);

  return {
    relief,
    version: current?.version ?? 0,
    results: enabled ? (current?.results ?? NONE) : NONE,
    metal: enabled ? (current?.metal ?? 0) : 0,
  };
}
