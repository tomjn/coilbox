import type { GalaxyNode } from "../model";
import type { Unrest } from "../unrest";
import type { PointEmitter } from "./particleLayer";

/**
 * How much fire and smoke grow as the camera pulls back. Less than the city
 * badges do (`markerZoom` in cityLayer.ts), because smoke that grew as much
 * would cover the next location.
 */
const ZOOM = 0.45;

/** Enough to bring them out of the landing pad on a capital. */
const FRONT = 2.5;

/** Drawn in this order, so the flames show in front of their own smoke. */
const LOOKS: Record<Unrest, readonly Omit<PointEmitter, "pos">[]> = {
  burning: [
    {
      kind: "point",
      sprite: "puff",
      blend: "alpha",
      count: 64,
      life: 6,
      rise: 7,
      drift: 4,
      spread: 0.5,
      size: [1, 3.4],
      color: ["#1f1b19", "#5c5856"],
      opacity: 0.45,
      zoom: ZOOM,
      front: FRONT,
    },
    {
      kind: "point",
      sprite: "soft",
      blend: "add",
      count: 14,
      life: 0.8,
      rise: 1.8,
      drift: 0.3,
      spread: 0.7,
      size: [1.4, 0.5],
      color: ["#ff6212", "#d92800"],
      opacity: 0.55,
      zoom: ZOOM,
      front: FRONT,
    },
  ],
  smouldering: [
    {
      kind: "point",
      sprite: "puff",
      blend: "alpha",
      count: 26,
      life: 6,
      rise: 5,
      drift: 3,
      spread: 0.3,
      size: [0.5, 1.8],
      color: ["#7b7b80", "#a8a8ad"],
      opacity: 0.45,
      zoom: ZOOM,
      front: FRONT,
    },
  ],
};

/**
 * The fire and smoke over the locations in `unrest`. One outside `visible`
 * gets none, because smoke in the fog would show the player where the enemy is
 * fighting. No `visible` means there is no fog.
 */
export function fireEmitters(
  nodes: readonly Pick<GalaxyNode, "id" | "pos">[],
  unrest: ReadonlyMap<string, Unrest> | undefined,
  visible: ReadonlySet<string> | undefined,
): PointEmitter[] {
  return nodes.flatMap(({ id, pos }) => {
    const state = unrest?.get(id);
    if (!state || (visible && !visible.has(id))) return [];
    return LOOKS[state].map((look) => ({ ...look, pos: [pos[0], pos[1]] }));
  });
}
