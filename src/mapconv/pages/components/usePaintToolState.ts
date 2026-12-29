/**
 * The Paint tool of the Compile page (issue #7360): its settings, and its brush on the 3D view.
 */

import { useSetting } from "@picoframe/frame";
import { useMemo } from "react";

import { asShapeOf, PAINT_SHAPES, type PaintShape } from "../../brushShapes";
import type { ShapeChoice } from "../../brushStamps";
import { MOST_PAINTED } from "../../groundPaint";
import type { MapDoc } from "../../mapDoc";
import { isMaterialKind, materialsOf } from "../../materialEdits";
import type { MaterialsState } from "../../useMaterials";
import type { SculptedGround } from "../../useStrokes";
import {
  FIRST_PAINT_BRUSH,
  type PaintToolState,
  type SavedPaintBrush,
} from "./paintToolContext";
import { type PaintBrush, usePaintBrush } from "./usePaintBrush";

/** The smallest radius, in elmos, which is the space between two values of the paint. */
export const LEAST_RADIUS = 4;

/** The setting that the brush is saved in, for every project. */
export const BRUSH_SETTING = "mapconv.compile.paintBrush";

/** What the author chose for the brush. */
export interface PaintChoice {
  erases: boolean;
  /** Null until one is chosen. */
  material: string | null;
}
export const FIRST_CHOICE: PaintChoice = { erases: false, material: null };

/** The ids that can be chosen where the map has as many materials as it can, or null for
 *  all. */
const onlyOf = (order: readonly string[]) =>
  order.length >= MOST_PAINTED ? [...new Set(order)] : null;

/** The material that the brush has: the chosen one, or the last that the map was painted with
 *  where that is not there. */
export function brushMaterial(
  { material }: PaintChoice,
  doc: MapDoc,
  order: readonly string[],
): string {
  const isThere =
    material !== null &&
    (onlyOf(order)?.includes(material) ??
      (isMaterialKind(material) ||
        materialsOf(doc).some(({ id }) => id === material)));
  return isThere ? material : (order.at(-1) ?? "sand");
}

export function usePaintToolState({
  choice,
  setChoice,
  material,
  materials,
  ground,
  whyNot,
  active,
  ...view
}: Pick<
  PaintBrush,
  "handle" | "active" | "worldWidth" | "worldHeight" | "symmetry" | "groundAt"
> & {
  choice: PaintChoice;
  setChoice: (choice: PaintChoice) => void;
  /** The id from {@link brushMaterial}. */
  material: string;
  materials: Pick<MaterialsState, "brush" | "brushError" | "pictures">;
  ground: Pick<SculptedGround, "painted" | "paintReady" | "paint" | "error">;
  whyNot: string | null;
}): PaintToolState {
  const [saved, setSaved] = useSetting<SavedPaintBrush>(
    BRUSH_SETTING,
    FIRST_PAINT_BRUSH,
  );
  const { radius, strength, angle, angleWay } = saved;
  const shape = useMemo<ShapeChoice<PaintShape>>(
    () => ({ shape: asShapeOf(PAINT_SHAPES, saved.shape), angle, angleWay }),
    [saved.shape, angle, angleWay],
  );
  const { erases } = choice;
  const { painted, paintReady, paint, error } = ground;
  const { brush, brushError, pictures } = materials;
  usePaintBrush({
    ...view,
    ...{ painted, radius, shape, strength: strength / 100 },
    // Only with a picture to show the stroke with.
    active: active && whyNot === null && paintReady && (erases || !!brush),
    material: erases ? null : material,
    onStroke: (moves) =>
      paint({ moves, material: moves.material === null ? null : brush }),
  });
  // One of this radius covers the map from any place on it.
  const largest = Math.max(
    LEAST_RADIUS,
    Math.hypot(view.worldWidth, view.worldHeight),
  );
  return {
    ...{ erases, material, shape, radius, strength, pictures, whyNot },
    setErases: (erases) => setChoice({ ...choice, erases }),
    setMaterial: (material) => setChoice({ erases: false, material }),
    only: onlyOf(painted.order),
    setShape: (next) => setSaved({ ...saved, ...next }),
    setRadius: (n) =>
      setSaved({
        ...saved,
        radius: Math.min(largest, Math.max(LEAST_RADIUS, n)),
      }),
    setStrength: (n) =>
      setSaved({ ...saved, strength: Math.min(100, Math.max(1, n)) }),
    error: (erases ? null : brushError) ?? error,
  };
}
