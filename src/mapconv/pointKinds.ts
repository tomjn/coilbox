/**
 * Which kind a point of an overlay has, and what stands on it (issue #7241).
 */

import type {
  MapFeature,
  OverlayPoint,
  PointKind,
  PointOverlay,
} from "./mapDoc";

const fromOf = (kind: PointKind) => kind.from ?? Number.NEGATIVE_INFINITY;

/**
 * The kinds a point of `value` can have: those with the highest From that is not
 * above it, or with the lowest From when there is no value or it is below them
 * all. A blank From is below every number.
 */
export function allowedKinds(
  kinds: readonly PointKind[],
  value: number | undefined,
): PointKind[] {
  const froms = kinds.map(fromOf);
  const below = froms.filter((from) => value !== undefined && from <= value);
  const best = below.length > 0 ? Math.max(...below) : Math.min(...froms);
  return kinds.filter((kind) => fromOf(kind) === best);
}

/** The id of one of the allowed kinds, or undefined with no kinds. `random` is
 *  `Math.random`'s shape. */
export function pickKind(
  kinds: readonly PointKind[],
  value: number | undefined,
  random: () => number = Math.random,
): string | undefined {
  const allowed = allowedKinds(kinds, value);
  return allowed[Math.floor(random() * allowed.length)]?.id;
}

/** The point's kind. None for a point with none, or with an id that the overlay
 *  does not have. */
export function kindOf(
  overlay: Pick<PointOverlay, "kinds">,
  point: OverlayPoint,
): PointKind | undefined {
  return overlay.kinds.find((one) => one.id === point.kind);
}

/** What stands on the points: one feature for each whose kind has one. */
export function pointFeatures(overlays: readonly PointOverlay[]): MapFeature[] {
  return overlays.flatMap((overlay) =>
    overlay.points.flatMap((point) => {
      const name = kindOf(overlay, point)?.feature;
      const { x, z, rot } = point;
      return name ? [{ name, x, z, rot }] : [];
    }),
  );
}
