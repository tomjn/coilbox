/**
 * The Metal tool's gestures on the 3D view (issue #6075): `usePointEditing` on
 * the metal spots, placing one only while there is an amount to give it.
 * `useMetalLayer` draws them.
 */

import type { MetalSpot } from "../../mapDoc";
import type { MetalLayer } from "./metalLayer";
import { type PointEditing, usePointEditing } from "./usePointEditing";

export interface MetalSpotEditing
  extends Omit<PointEditing, "layer" | "points" | "canPlace" | "onRefused"> {
  layer: MetalLayer | null;
  spots: MetalSpot[];
  /** The amount a new spot is given, or null when none has been typed. */
  amount: number | null;
  /** A click on the ground with no amount to place. */
  onNeedAmount: () => void;
}

export function useMetalSpotEditing({
  spots,
  amount,
  onNeedAmount,
  ...rest
}: MetalSpotEditing): void {
  usePointEditing({
    ...rest,
    points: spots,
    canPlace: amount !== null,
    onRefused: onNeedAmount,
  });
}
