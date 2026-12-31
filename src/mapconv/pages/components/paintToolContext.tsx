/**
 * What the Paint tool's panel needs from the Compile page beyond the map document (issue
 * #7360). The page owns it, because the brush on the 3D view reads the same settings.
 */

import { createContext, useContext } from "react";

import type { PaintShape } from "../../brushShapes";
import type { ShapeChoice } from "../../brushStamps";
import type { KeptRule } from "../../mapDoc";
import type { MaterialsState } from "../../useMaterials";

/** What is kept of the brush between projects. */
export interface SavedPaintBrush extends ShapeChoice<PaintShape> {
  /** In elmos. */
  radius: number;
  /** From 1 to 100. */
  strength: number;
}

export const FIRST_PAINT_BRUSH: SavedPaintBrush = {
  shape: "disc",
  angle: 0,
  angleWay: "fixed",
  radius: 64,
  strength: 100,
};

/** What the brush does: lay a material down, take paint away, or keep a rule of Automatic
 *  ground, or those of Automatic features, off and let them back in, or protect the ground from
 *  being deformed in a match and stop that. */
export type PaintWay =
  | ("paint" | "erase" | "keepOff" | "letIn")
  | ("protect" | "unprotect");

export interface PaintToolState {
  way: PaintWay;
  setWay: (way: PaintWay) => void;
  /** The rule that it keeps off or lets in. */
  rule: KeptRule;
  setRule: (rule: KeptRule) => void;
  /** The rules that can be chosen, which are those that show on the map. */
  rules: readonly KeptRule[];
  /** The id of the material that the brush lays down. */
  material: string;
  setMaterial: (id: string) => void;
  /** The ids that can be chosen, or null for all. */
  only: readonly string[] | null;
  shape: ShapeChoice<PaintShape>;
  setShape: (shape: ShapeChoice<PaintShape>) => void;
  radius: number;
  setRadius: (radius: number) => void;
  strength: number;
  setStrength: (strength: number) => void;
  pictures: MaterialsState["pictures"];
  /** Why the ground cannot be painted now. */
  whyNot: string | null;
  /** Why the brush cannot lay the material down, or why the last stroke was not kept. */
  error: string | null;
}

const NONE: PaintToolState = {
  way: "paint",
  setWay: () => {},
  rule: "slopes",
  setRule: () => {},
  rules: [],
  material: "",
  setMaterial: () => {},
  only: null,
  shape: FIRST_PAINT_BRUSH,
  setShape: () => {},
  radius: FIRST_PAINT_BRUSH.radius,
  setRadius: () => {},
  strength: FIRST_PAINT_BRUSH.strength,
  setStrength: () => {},
  pictures: new Map(),
  whyNot: null,
  error: null,
};

const Context = createContext<PaintToolState>(NONE);

export const PaintToolProvider = Context.Provider;

export const usePaintTool = (): PaintToolState => useContext(Context);
