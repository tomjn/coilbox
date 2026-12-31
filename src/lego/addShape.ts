/**
 * Adding a generated shape from the parts strip (#3337).
 *
 * Lands where `addPart` in the builder puts a part: a new piece at its parent's
 * origin, hanging off whatever is selected. Only the kind and its numbers are
 * stored, as `shapes.ts` describes.
 */

import { type LegoProject, uniquePieceName } from "./model";
import type { LoadedPack } from "./pack";
import { mostUsedSwatch } from "./roundShape";
import { type LegoShape, SHAPE_KINDS, type ShapeKind } from "./shapes";
import type { Vec3 } from "./snapping";
import { addShapePiece } from "./wheelAxle";

/** The options of a shape that are lengths. The rest are counts and choices. */
const LENGTHS = new Set(["inner", "top", "low"]);

const shapesOfPack = new WeakMap<object, ShapeKind[]>();

/**
 * The shapes a library offers, at the size a new one has there. A shape of 1 is
 * lost inside the parts of a library that is built in elmos, so a library can
 * state its own `shapeSize`. One that is not a positive number is ignored.
 */
export function packShapes({
  manifest,
}: Pick<LoadedPack, "manifest">): ShapeKind[] {
  const side = manifest.shapeSize;
  if (typeof side !== "number" || !Number.isFinite(side) || side <= 0)
    return SHAPE_KINDS;
  let shapes = shapesOfPack.get(manifest);
  if (!shapes) {
    shapes = SHAPE_KINDS.map((kind) => ({
      ...kind,
      // Read when it is shown, as the language can change.
      get label() {
        return kind.label;
      },
      size: kind.size.map((n) => n * side) as Vec3,
      options: Object.fromEntries(
        Object.entries(kind.options ?? {}).map(([name, value]) => [
          name,
          LENGTHS.has(name) ? value * side : value,
        ]),
      ),
    }));
    shapesOfPack.set(manifest, shapes);
  }
  return shapes;
}

/**
 * The numbers a new shape of this kind starts with, or null when the pack lists
 * no swatches, which means it offers no shapes. It takes the colourway most of
 * the unit's parts use, or the pack's first swatch when none has one.
 */
export function newShape(
  project: LegoProject,
  info: ShapeKind,
  pack: Pick<LoadedPack, "manifest" | "byId">,
): LegoShape | null {
  const swatches = pack.manifest.swatches ?? [];
  if (swatches.length === 0) return null;
  return {
    kind: info.kind,
    size: [...info.size],
    swatch: mostUsedSwatch(project, pack, swatches),
    ...(info.options ? { options: { ...info.options } } : {}),
  };
}

/**
 * A shape as the inventory shows it, before a unit gives it a colourway: in the
 * library's first swatch.
 */
export function shapeOnShow(
  info: ShapeKind,
  pack: Pick<LoadedPack, "manifest">,
): LegoShape {
  const swatch = pack.manifest.swatches?.[0]?.id;
  return {
    kind: info.kind,
    size: info.size,
    ...(swatch ? { swatch } : {}),
    ...(info.options ? { options: info.options } : {}),
  };
}

/**
 * The project with a new shape of this kind added under `parentId`, at the
 * parent's origin unless given a `position` in the parent's axes, or null when
 * `newShape` is. A round shape landing at or under a wheel is turned to spin
 * about its axle.
 */
export function addShape(
  project: LegoProject,
  info: ShapeKind,
  pack: Pick<LoadedPack, "manifest" | "byId">,
  parentId: string,
  pieceId: string,
  position: Vec3 = [0, 0, 0],
): LegoProject | null {
  const shape = newShape(project, info, pack);
  if (!shape) return null;
  return addShapePiece(project, {
    id: pieceId,
    name: uniquePieceName(
      info.id,
      project.pieces.map((piece) => piece.name),
    ),
    parentId,
    partId: null,
    shape,
    position,
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  });
}
