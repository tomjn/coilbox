/**
 * The Paint tool of the Compile page (issue #7360): its settings, and its brush on the 3D view.
 */

import { useSetting } from "@picoframe/frame";
import { useMemo } from "react";
import { asShapeOf, PAINT_SHAPES, type PaintShape } from "../../brushShapes";
import type { ShapeChoice } from "../../brushStamps";
import {
  featuresOffAs,
  PROTECTED,
  protectedAs,
  rulesOffAs,
} from "../../groundPaint";
import { landformMaterials, onlyMaterials } from "../../landformPaint";
import {
  type AutoGround,
  type KeptRule,
  type Landform,
  type MapDoc,
  RULES,
} from "../../mapDoc";
import { isMaterialKind, materialsOf } from "../../materialEdits";
import { useChosenShape } from "../../useBrushShapes";
import type { MaterialsState } from "../../useMaterials";
import type { SculptedGround } from "../../useStrokes";
import {
  FIRST_PAINT_BRUSH,
  type PaintToolState,
  type PaintWay,
  type SavedPaintBrush,
} from "./paintToolContext";
import { type PaintBrush, usePaintBrush } from "./usePaintBrush";

/** The smallest radius, in elmos, which is the space between two values of the paint. */
export const LEAST_RADIUS = 4;

/** The setting that the brush is saved in, for every project. */
export const BRUSH_SETTING = "mapconv.compile.paintBrush";

/** What Keep a rule off can be used on. */
export const KEPT_RULES: readonly KeptRule[] = [...RULES, "features"];

/** What the author chose for the brush. */
export interface PaintChoice {
  way: PaintWay;
  /** Null until one is chosen. */
  material: string | null;
  rule: KeptRule | null;
}
export const FIRST_CHOICE: PaintChoice = {
  ...{ way: "paint", material: null, rule: null },
};

/** Whether the brush keeps the rules of Automatic features off, or lets them back in, where
 *  the map has one and `rules` are those that lay a material on its ground. */
export const isOnFeatures = (
  { way, rule }: PaintChoice,
  rules: AutoGround | undefined,
): boolean =>
  (way === "keepOff" || way === "letIn") &&
  (rule === "features" || !RULES.some((name) => rules?.[name].on));

/** The material that the brush has: the chosen one, or the last that the map was painted with
 *  where that is not there. */
export function brushMaterial(
  { material }: PaintChoice,
  doc: MapDoc,
  order: readonly string[],
): string {
  const isThere =
    material !== null &&
    (onlyMaterials(order, landformMaterials(doc.landforms))?.includes(
      material,
    ) ??
      (isMaterialKind(material) ||
        materialsOf(doc).some(({ id }) => id === material)));
  return isThere ? material : (order.at(-1) ?? "sand");
}

/** Whether the brush protects the ground, or stops that. */
export const isOnGround = (way: PaintWay): boolean =>
  way === "protect" || way === "unprotect";

export function usePaintToolState({
  choice,
  setChoice,
  material,
  materials,
  rules,
  hasFeatureRules,
  tint,
  protectedTint,
  ground,
  whyNotProtect,
  active,
  landforms,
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
  /** The rules that lay a material on the ground, or absent for none. */
  rules?: AutoGround;
  /** Whether there is a rule of Automatic features. */
  hasFeatureRules: boolean;
  /** Shows where those are kept off. */
  tint: PaintBrush["tint"];
  /** Shows the ground that is protected. */
  protectedTint: PaintBrush["tint"];
  ground: Pick<
    SculptedGround,
    | "painted"
    | "paintReady"
    | "paint"
    | "rulesOff"
    | "rulesReady"
    | "featuresOff"
    | "featuresReady"
    | "protected"
    | "protectedReady"
    | "keepOff"
    | "error"
  >;
  whyNot: string | null;
  /** Why it has no use to protect ground. */
  whyNotProtect: string | null;
  /** The ramps and paths, whose materials take room too. */
  landforms?: readonly Landform[];
}): PaintToolState {
  const [saved, setSaved] = useSetting<SavedPaintBrush>(
    BRUSH_SETTING,
    FIRST_PAINT_BRUSH,
  );
  const { radius, strength, angle, angleWay } = saved;
  const { list, read } = useChosenShape(saved.shape);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ring is drawn anew once it is read
  const shape = useMemo<ShapeChoice<PaintShape>>(
    () => ({
      shape: asShapeOf(PAINT_SHAPES, saved.shape, list),
      angle,
      angleWay,
    }),
    [saved.shape, angle, angleWay, list, read],
  );
  const { painted, paintReady, paint, error } = ground;
  const { rulesOff, rulesReady, keepOff } = ground;
  const { featuresOff, featuresReady } = ground;
  const shown = KEPT_RULES.filter((name) =>
    name === "features" ? hasFeatureRules : rules?.[name].on,
  );
  const [first] = shown;
  const rule = shown.find((name) => name === choice.rule) ?? first ?? RULES[0];
  // A rule that is off does not show, so there is nothing to keep off.
  const onGround = isOnGround(choice.way);
  const isPaint = choice.way === "paint" || choice.way === "erase";
  const way = isPaint || onGround || first ? choice.way : "paint";
  const onRule = way === "keepOff" || way === "letIn";
  const alone = onRule || onGround;
  const whyNot = view.whyNot ?? (onGround ? whyNotProtect : null);
  const onFeatures = onRule && rule === "features";
  const { protected: safe, protectedReady } = ground;
  const kept = useMemo(
    () =>
      onGround
        ? protectedAs(safe)
        : onFeatures
          ? featuresOffAs(featuresOff)
          : rulesOffAs(rulesOff),
    [onGround, safe, onFeatures, featuresOff, rulesOff],
  );
  const { brush, brushError, pictures } = materials;
  // Only paint lays a material down.
  const ready = way !== "paint" || !!brush;
  usePaintBrush({
    ...{ ...view, ready },
    ...{ radius, shape, strength: onGround ? 1 : strength / 100 },
    painted: alone ? kept : painted,
    // A stroke can start while the picture of its material is copied, or the drag would turn
    // the camera.
    active:
      active &&
      whyNot === null &&
      (onGround
        ? protectedReady
        : onFeatures
          ? featuresReady
          : onRule
            ? rulesReady
            : paintReady && (ready || brushError === null)),
    material: onGround
      ? PROTECTED
      : onRule
        ? rule
        : way === "erase"
          ? null
          : material,
    ...(onFeatures && { tint }),
    ...(onGround && { tint: protectedTint, whole: true }),
    ...(alone && {
      alone: way === "keepOff" || way === "protect" ? "add" : "take",
    }),
    onStroke: (moves) =>
      moves.alone
        ? keepOff(moves)
        : paint({ moves, material: moves.material === null ? null : brush }),
  });
  // One of this radius covers the map from any place on it.
  const largest = Math.max(
    LEAST_RADIUS,
    Math.hypot(view.worldWidth, view.worldHeight),
  );
  return {
    ...{ way, material, shape, radius, strength, pictures, whyNot },
    ...{ rule, rules: shown },
    setWay: (way) => setChoice({ ...choice, way }),
    setMaterial: (material) => setChoice({ ...choice, way: "paint", material }),
    setRule: (rule) => setChoice({ ...choice, rule }),
    only: onlyMaterials(painted.order, landformMaterials(landforms)),
    setShape: (next) => setSaved({ ...saved, ...next }),
    setRadius: (n) =>
      setSaved({
        ...saved,
        radius: Math.min(largest, Math.max(LEAST_RADIUS, n)),
      }),
    setStrength: (n) =>
      setSaved({ ...saved, strength: Math.min(100, Math.max(1, n)) }),
    error: (way === "paint" ? brushError : null) ?? error,
  };
}
