/**
 * The Sculpt tool of the Compile page (issue #7354): its settings, and its brush on the 3D
 * view.
 */

import { useState } from "react";

import type { Heights } from "../../playability";
import type { SculptedGround } from "../../useStrokes";
import type { SculptToolState } from "./sculptToolContext";
import { type SculptBrush, useSculptBrush } from "./useSculptBrush";

/** The smallest radius, in elmos, which is the space between two heights. */
export const LEAST_RADIUS = 8;

export function useSculptToolState({
  ground,
  whyNot,
  sculpted,
  active,
  worldWidth,
  worldHeight,
  ...view
}: Pick<
  SculptBrush,
  "handle" | "active" | "worldWidth" | "worldHeight" | "symmetry"
> & {
  ground: { heights: Heights | null; under: Heights | null };
  whyNot: string | null;
  sculpted: SculptedGround;
}): SculptToolState {
  const [way, setWay] = useState<SculptToolState["way"]>("raise");
  const [radius, setRadius] = useState(128);
  const [strength, setStrength] = useState(30);
  const { changes, clear, error } = sculpted;
  // At the full strength the middle moves by the radius in a second, so that a brush of any
  // size makes a slope as fast.
  const speed = (radius * strength) / 100;
  useSculptBrush({
    ...view,
    ...{ worldWidth, worldHeight, changes, radius },
    active: active && whyNot === null && sculpted.ready,
    heights: ground.heights,
    under: ground.under,
    speed: way === "raise" ? speed : -speed,
    onStroke: sculpted.add,
  });
  // One of this radius covers the map from any place on it.
  const largest = Math.max(LEAST_RADIUS, Math.hypot(worldWidth, worldHeight));
  return {
    ...{ way, setWay, radius, strength, clear, whyNot, error },
    setRadius: (n) => setRadius(Math.min(largest, Math.max(LEAST_RADIUS, n))),
    setStrength: (n) => setStrength(Math.min(100, Math.max(1, n))),
  };
}
