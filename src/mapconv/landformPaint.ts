/**
 * The materials of ramps and paths on the ground (issue #7361), worked out from their numbers
 * into the same amounts as paint. They are not saved. Compile works out the same ones.
 */

import {
  lay,
  MOST_PAINTED,
  NO_PAINT,
  PAINT_SQUARE,
  PAINT_STEP,
  type Painted,
  type PaintSquares,
  PLANE,
  trimmed,
} from "./groundPaint";
import {
  acrossOf,
  ChangedSquares,
  type Grid,
  inOrder,
  type Lattice,
  squareRect,
  squaresOf,
  type Visit,
  visitPath,
  visitRamp,
} from "./landforms";
import type { Landform } from "./mapDoc";

/** The values of paint. The edge of a flat middle is this soft, half of it on either side. */
const AMOUNTS: Lattice = {
  ...{ step: PAINT_STEP, first: PAINT_STEP / 2, square: PAINT_SQUARE },
  margin: PAINT_STEP / 2,
};

/** The ids of the materials that ramps and paths have, each once. */
export const landformMaterials = (
  landforms: readonly Landform[] = [],
): string[] => [
  ...new Set(
    landforms.flatMap(({ material, sideMaterial }) =>
      [material, sideMaterial].filter((id) => id !== undefined),
    ),
  ),
];

/**
 * The planes of the 3D view's paint: those of `order`, and then one for each other material of
 * the ramps and paths. There is room for {@link MOST_PAINTED}. The paint's own never move.
 */
export const planesWith = (
  order: readonly string[],
  others: readonly string[],
): readonly string[] => {
  const more = others.filter((id) => !order.includes(id));
  return more.length > 0 ? [...order, ...more].slice(0, MOST_PAINTED) : order;
};

/** The only materials that can still be laid on the ground, or null for any. `others` are
 *  those of ramps and paths, which need room beside the paint's. */
export function onlyMaterials(
  order: readonly string[],
  others: readonly string[] = [],
): string[] | null {
  const planes = planesWith(order, others);
  return planes.length >= MOST_PAINTED ? [...new Set(planes)] : null;
}

/** What a landform is made of. An undefined one is None. */
export type LandformMaterials = Pick<Landform, "material" | "sideMaterial">;

/** The landform with other materials, for those that are named. */
export function withLandformMaterials(
  landform: Landform,
  change: LandformMaterials,
): Landform {
  const { material, sideMaterial, ...rest } = { ...landform, ...change };
  return {
    ...rest,
    ...(material !== undefined && { material }),
    ...(sideMaterial !== undefined && { sideMaterial }),
  } as Landform;
}

/** Members of a group with the same materials are laid as one. */
const unitOf = ({ id, group, material, sideMaterial }: Landform) =>
  JSON.stringify([group ?? null, group ?? id, material, sideMaterial]);

// Of the landforms that are laid as one, for the values of a square: how much there is of the
// middle, and of the middle and the sides together.
const middles = new Float64Array(PLANE);
const wholes = new Float64Array(PLANE);

/**
 * The materials of the ramps and paths of a map, while they change. It works out only the
 * squares where one of them has changed, and the others are the same arrays as before.
 */
export class LandformPaint {
  private readonly grid: Grid;
  private squares: ChangedSquares;
  private made: Painted = NO_PAINT;

  /** The sides of the map in elmos. */
  constructor(map: { width: number; height: number }) {
    this.grid = {
      width: Math.ceil(map.width / PAINT_STEP),
      height: Math.ceil(map.height / PAINT_STEP),
      lattice: AMOUNTS,
    };
    this.squares = new ChangedSquares(this.grid);
  }

  /** How much there is of each material. Where `isBehind`, the rough edge of a path is not
   *  that of its new length yet, past what was dragged. */
  update(landforms: readonly Landform[]): Painted {
    const order = landformMaterials(landforms);
    if (order.join() !== this.made.order.join()) {
      this.squares = new ChangedSquares(this.grid);
      this.made = order.length > 0 ? { order, squares: new Map() } : NO_PAINT;
    }
    if (order.length > 0) this.lay(this.squares.to(landforms));
    return this.made;
  }

  get isBehind(): boolean {
    return this.squares.behind.size > 0;
  }

  /** The amounts of the last update with nothing behind. */
  catchUp(): Painted {
    this.lay(new Set(this.squares.behind));
    return this.made;
  }

  private lay(changed: ReadonlySet<number>) {
    if (changed.size === 0) return;
    const { grid, made } = this;
    const { last, behind } = this.squares;
    const all = inOrder(last).map((landform) => ({
      ...{ landform, unit: unitOf(landform) },
      squares: squaresOf(landform, grid),
    }));
    const squares = new Map(made.squares);
    const across = acrossOf(grid);
    for (const square of changed) {
      behind.delete(square);
      const key = `${square % across},${Math.floor(square / across)}`;
      const own = all.filter(({ squares }) => squares.has(square));
      const values = this.squareWith(square, own);
      if (values && values.length > 0) squares.set(key, values);
      else squares.delete(key);
    }
    this.made = { order: made.order, squares };
  }

  /** The amounts in a square, or null without any. */
  private squareWith(
    square: number,
    own: readonly {
      landform: Landform;
      unit: string;
      squares: ReturnType<typeof squaresOf>;
    }[],
  ): Uint8Array | null {
    const { grid, made } = this;
    const { order } = made;
    // One with no material only takes away what is under it.
    const first = own.findIndex(
      ({ landform: { material, sideMaterial } }) =>
        material !== undefined || sideMaterial !== undefined,
    );
    if (first < 0) return null;
    const rect = squareRect(square, grid);
    const visit: Visit = (x, z, share, _, inside) => {
      const at = (z - rect.z0) * PAINT_SQUARE + x - rect.x0;
      const middle = Math.min(1, Math.max(0, inside / PAINT_STEP + 0.5));
      if (middle > middles[at]) middles[at] = middle;
      if (share <= 0) return;
      const whole = Math.max(share, middle);
      if (whole > wholes[at]) wholes[at] = whole;
    };
    const planeOf = (id: string | undefined) =>
      id === undefined ? null : order.indexOf(id);
    const values = new Uint8Array(order.length * PLANE);
    const laid = new Set<string>();
    for (const { unit, landform } of own.slice(first)) {
      if (laid.has(unit)) continue;
      laid.add(unit);
      middles.fill(0);
      wholes.fill(0);
      for (const one of own) {
        if (one.unit !== unit) continue;
        if (one.landform.kind === "ramp")
          visitRamp(one.landform, rect, visit, AMOUNTS);
        else {
          const pieces = one.squares.get(square) ?? [];
          visitPath(one.landform, pieces, rect, () => 0, visit, AMOUNTS);
        }
      }
      // The sides first and under the middle too. Side by side the two would let the ground
      // show between them.
      const { material, sideMaterial } = landform;
      lay(values, values, wholes, planeOf(sideMaterial), 0, PLANE);
      lay(values, values, middles, planeOf(material), 0, PLANE);
    }
    return trimmed(values);
  }
}

/** The amounts of ramps and paths, as the 3D view lays them under the paint. */
export interface UnderPaint {
  squares: PaintSquares;
  /** For each of their planes the one of the paint that has its material, or -1 for one that
   *  cannot be shown. */
  planes: readonly number[];
}

/** `names` are the ids of the materials by the planes of the paint. */
export const underPaint = (
  { order, squares }: Painted,
  names: readonly string[] = [],
): UnderPaint => ({ squares, planes: order.map((id) => names.indexOf(id)) });

/**
 * A square of paint with a square of a landform's materials under it. Only the values of a part
 * of it are filled in: `width` by `height` of them from the one numbered `at`.
 */
export function withUnder(
  paint: Uint8Array | undefined,
  under: Uint8Array,
  planes: readonly number[],
  { at, width, height }: { at: number; width: number; height: number },
): Uint8Array {
  const painted = (paint?.length ?? 0) / PLANE;
  const count = Math.max(painted, ...planes.map((plane) => plane + 1));
  const all = new Uint8Array(count * PLANE);
  const own = Math.min(planes.length, under.length / PLANE);
  if (!paint) {
    for (let n = 0; n < own; n++)
      if (planes[n] >= 0)
        all.set(under.subarray(n * PLANE, (n + 1) * PLANE), planes[n] * PLANE);
    return all;
  }
  for (let row = 0; row < height; row++) {
    const first = at + row * PAINT_SQUARE;
    for (let value = first; value < first + width; value++) {
      let left = 255;
      for (let n = 0; n < painted; n++) {
        const amount = paint[n * PLANE + value];
        all[n * PLANE + value] = amount;
        left -= amount;
      }
      const bare = left;
      for (let n = 0; n < own && left > 0; n++) {
        const amount = under[n * PLANE + value];
        if (amount === 0 || planes[n] < 0) continue;
        const shown = Math.min(left, Math.floor((amount * bare) / 255 + 0.5));
        all[planes[n] * PLANE + value] += shown;
        left -= shown;
      }
    }
  }
  return all;
}
