import { useEffect, useRef } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import type { UnitCircles } from "./replayMapView/circles";
import type { UnitIcons } from "./replayMapView/icons";
import type { TeamStyle } from "./replayMapView/paint";
import type { RangeRings } from "./replayMapView/rings";
import { NO_LINES, type TargetLines } from "./replayMapView/targets";
import {
  createUnitDotsLayer,
  type DotGround,
  type UnitDotsLayer,
} from "./replayMapView/unitDots3d";
import type { ReplayTrackHandle } from "./replayTrack";
import { useMatchClock } from "./useMatchClock";

/**
 * Puts the recorded match's units on the 3D view as the game's icons, or dots
 * where there are none, at the page's match clock. Nothing is drawn without the scene, the open track and the ground to
 * stand on. The layer is made again when any of those changes and disposed when
 * the view unmounts.
 *
 * `track` must be the handle the flat map reads too, and `null` until the
 * match clock has the track's range.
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
): void {
  const barsRef = useRef(bars);
  barsRef.current = bars;
  const ringsRef = useRef(rings);
  ringsRef.current = rings;
  const circlesRef = useRef(circles);
  circlesRef.current = circles;
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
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
      env: {
        requestFrame: (callback) => requestAnimationFrame(callback),
        cancelFrame: (id) => cancelAnimationFrame(id),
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
    layerRef.current?.setTargets(targets);
  }, [targets]);
}
