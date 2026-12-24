import { useEffect, useMemo, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { cancelViewFrame, requestViewFrame } from "@/lib/viewHold";
import type { UnitCircles } from "./replayMapView/circles";
import { type GroundMarks, NO_MARKS } from "./replayMapView/groundMarks3d";
import type { UnitIcons } from "./replayMapView/icons";
import type { TeamStyle } from "./replayMapView/paint";
import type { RangeRings } from "./replayMapView/rings";
import { NO_LINES, type TargetLines } from "./replayMapView/targets";
import {
  createUnitDotsLayer,
  type DotGround,
  type ModelFeatures,
  type PickedUnit,
  type UnitDotsLayer,
  type UnitRing,
} from "./replayMapView/unitDots3d";
import type { ReplayTrackHandle } from "./replayTrack";
import { useMatchClock } from "./useMatchClock";

/** The unit ringed on the 3D view, and where its ring is told to. */
export interface NamedUnit3d {
  /** The serial of the unit to ring, or null for none. */
  highlight: number | null;
  /** Told after each picture where the ring is, in the pixels of `overlay`. */
  onRing?: (ring: UnitRing | null, overlay: HTMLCanvasElement) => void;
  /** Called when the ringed unit leaves the picture, as when it dies. */
  onHighlightLost?: () => void;
}

const NO_NAMED: NamedUnit3d = { highlight: null };

/**
 * Puts the recorded match's units on the 3D view as the game's icons, or dots
 * where there are none, at the page's match clock. Nothing is drawn without the scene, the open track and the ground to
 * stand on. The layer is made again when any of those changes and disposed when
 * the view unmounts.
 *
 * `track` must be the handle the flat map reads too, and `null` until the
 * match clock has the track's range.
 *
 * Returns what finds the unit under the pointer, from the layer there is then.
 */
export function useUnitDots3d(
  view: MapScene3D | null,
  track: ReplayTrackHandle | null,
  teams: ReadonlyMap<number, TeamStyle>,
  ground: DotGround | null,
  icons: UnitIcons | null,
  explosions: boolean,
  states: readonly string[] | null = null,
  bars = false,
  rings: RangeRings | null = null,
  circles: UnitCircles | null = null,
  targets: TargetLines = NO_LINES,
  named: NamedUnit3d = NO_NAMED,
  marks: GroundMarks = NO_MARKS,
  viewAs: number | null = null,
  features: ModelFeatures | null = null,
): UnitPicker {
  const featuresRef = useRef(features);
  featuresRef.current = features;
  const marksRef = useRef(marks);
  marksRef.current = marks;
  const highlightRef = useRef(named.highlight);
  highlightRef.current = named.highlight;
  const onRingRef = useRef(named.onRing);
  onRingRef.current = named.onRing;
  const onLostRef = useRef(named.onHighlightLost);
  onLostRef.current = named.onHighlightLost;
  const barsRef = useRef(bars);
  barsRef.current = bars;
  const ringsRef = useRef(rings);
  ringsRef.current = rings;
  const circlesRef = useRef(circles);
  circlesRef.current = circles;
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const viewAsRef = useRef(viewAs);
  viewAsRef.current = viewAs;
  const explosionsRef = useRef(explosions);
  explosionsRef.current = explosions;
  const statesRef = useRef(states);
  statesRef.current = states;
  const { clock } = useMatchClock();
  const layerRef = useRef<UnitDotsLayer | null>(null);
  const teamsRef = useRef(teams);
  teamsRef.current = teams;
  const iconsRef = useRef(icons);
  iconsRef.current = icons;

  useEffect(() => {
    if (!view || !track || !ground) return;
    const layer = createUnitDotsLayer({
      view,
      track,
      clock,
      teams: teamsRef.current,
      ground,
      icons: iconsRef.current,
      explosions: explosionsRef.current,
      states: statesRef.current,
      bars: barsRef.current,
      rings: ringsRef.current,
      circles: circlesRef.current,
      targets: targetsRef.current,
      marks: marksRef.current,
      highlight: highlightRef.current,
      viewAs: viewAsRef.current,
      features: featuresRef.current,
      onRing: (ring, overlay) => onRingRef.current?.(ring, overlay),
      onHighlightLost: () => onLostRef.current?.(),
      env: {
        requestFrame: requestViewFrame,
        cancelFrame: cancelViewFrame,
      },
    });
    layerRef.current = layer;
    return () => {
      layer.dispose();
      layerRef.current = null;
    };
  }, [view, track, ground, clock]);

  useEffect(() => {
    layerRef.current?.setTeams(teams);
  }, [teams]);

  useEffect(() => {
    layerRef.current?.setIcons(icons);
  }, [icons]);

  useEffect(() => {
    layerRef.current?.setExplosions(explosions);
  }, [explosions]);

  useEffect(() => {
    layerRef.current?.setStates(states);
  }, [states]);

  useEffect(() => {
    layerRef.current?.setBars(bars);
  }, [bars]);

  useEffect(() => {
    layerRef.current?.setRings(rings);
  }, [rings]);

  useEffect(() => {
    layerRef.current?.setCircles(circles);
  }, [circles]);

  useEffect(() => {
    layerRef.current?.setViewAs(viewAs);
  }, [viewAs]);

  useEffect(() => {
    layerRef.current?.setFeatures(features);
  }, [features]);

  useEffect(() => {
    layerRef.current?.setTargets(targets);
  }, [targets]);

  useEffect(() => {
    layerRef.current?.setMarks(marks);
  }, [marks]);

  useEffect(() => {
    layerRef.current?.setHighlight(named.highlight);
  }, [named.highlight]);

  // The same object for the hook's life, so making a layer renders nothing.
  return useMemo(
    () => ({ pick: (x, y) => layerRef.current?.pick(x, y) ?? null }),
    [],
  );
}

/** Finds the unit under a point of the view's canvas, in CSS pixels. */
export interface UnitPicker {
  pick(x: number, y: number): PickedUnit | null;
}
