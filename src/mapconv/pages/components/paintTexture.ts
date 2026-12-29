/**
 * The texture that paints the ground of the 3D view (issue #7360): how much there is of each
 * material for every 4 elmos of the map. A layer has four materials.
 *
 * On a map of 32 by 32 units a layer takes 64 MB of the graphics card. The page keeps only the
 * squares that have paint, so what changes is written from those, and the texture has nothing
 * else until then.
 *
 * Where a rule of Automatic ground is on (issue #7359), one more layer has where the three are
 * kept off, and how close the waterline is in the fourth channel.
 */

import * as THREE from "three";
import type { HeightRect } from "@/lib/mapScene";
import {
  NO_PAINT,
  PAINT_SQUARE,
  PAINT_STEP,
  type PaintSquares,
  PLANE,
  partsOf,
} from "../../groundPaint";
import { type UnderPaint, withUnder } from "../../landformPaint";

/** The materials in one layer. */
export const PLANES = 4;

const rgba = (data: Uint8Array | null, width: number, height: number) =>
  new THREE.DataTexture(
    data as Uint8Array<ArrayBuffer> | null,
    width,
    height,
    THREE.RGBAFormat,
  );

/** One layer or more that is written from the same squares. */
interface Part {
  first: number;
  count: number;
  /** What the texture has. A square that a stroke has drawn on is not here. */
  held: PaintSquares;
  /** The squares that a stroke has drawn on since the page's were laid. */
  drawn: Set<string>;
}
const part = (first: number, count: number): Part => ({
  ...{ first, count, held: NO_PAINT.squares, drawn: new Set() },
});

/** A square of the map in values. */
function squareRect(key: string): HeightRect {
  const [column, row] = key.split(",").map(Number);
  const [x0, z0] = [column * PAINT_SQUARE, row * PAINT_SQUARE];
  return { x0, z0, x1: x0 + PAINT_SQUARE, z1: z0 + PAINT_SQUARE };
}

const NOTHING: UnderPaint = { squares: NO_PAINT.squares, planes: [] };

export class PaintTexture {
  readonly texture: THREE.DataArrayTexture;
  private readonly width: number;
  private readonly height: number;
  private readonly paint: Part;
  private readonly rules: Part | null;
  /** What the texture has of ramps and paths under the paint. */
  private under = NOTHING;
  /** How close the waterline is, for every value of the map. */
  private near: Uint8Array | null = null;
  /** Holds what is written while it is sent. */
  private part = new Uint8Array();

  constructor(
    /** In elmos. */
    map: { width: number; height: number },
    /** Those of paint. */
    readonly layers: number,
    /** Whether there is a layer for the rules, which is the last. */
    readonly hasRules: boolean,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    this.width = Math.ceil(map.width / PAINT_STEP);
    this.height = Math.ceil(map.height / PAINT_STEP);
    this.paint = part(0, layers);
    this.rules = hasRules ? part(layers, 1) : null;
    const { width, height } = this;
    const depth = layers + (hasRules ? 1 : 0);
    this.texture = new THREE.DataArrayTexture(null, width, height, depth);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    // The room is made without anything to put there, and that starts out as 0.
    this.texture.source.dataReady = false;
    this.texture.needsUpdate = true;
  }

  /** Shows these squares over those of the ramps and paths, whatever {@link show} has put
   *  there since the last ones. */
  lay(squares: PaintSquares, under: UnderPaint) {
    const { squares: last, planes } = this.under;
    const isMoved = planes.join() !== under.planes.join();
    for (const key of new Set([...last.keys(), ...under.squares.keys()]))
      if (isMoved || last.get(key) !== under.squares.get(key))
        this.paint.drawn.add(key);
    this.under = under;
    this.layPart(this.paint, squares);
  }

  /** Shows other ramps and paths under the paint that is there. */
  layUnder(under: UnderPaint) {
    this.lay(this.paint.held, under);
  }

  /** The same of where the rules are kept off, with how close the waterline is. That is
   *  written once and is another array for other heights. */
  layRules(squares: PaintSquares, near: Uint8Array | null) {
    if (!this.rules) return;
    const last = this.near;
    this.near = near?.length === this.width * this.height ? near : null;
    if (this.near !== last)
      for (const key of this.movedSquares(last)) this.rules.drawn.add(key);
    this.layPart(this.rules, squares);
  }

  /** Shows one part of these squares, in values from the north west. */
  show(squares: PaintSquares, rect: HeightRect, of: "paint" | "rulesOff") {
    const to = of === "paint" ? this.paint : this.rules;
    if (!to) return;
    for (const { key } of this.write(to, squares, rect)) to.drawn.add(key);
  }

  dispose() {
    this.texture.dispose();
  }

  private layPart(to: Part, squares: PaintSquares) {
    const { held, drawn } = to;
    for (const key of new Set([...held.keys(), ...squares.keys(), ...drawn]))
      if (held.get(key) !== squares.get(key) || drawn.has(key))
        this.write(to, squares, squareRect(key));
    to.held = squares;
    drawn.clear();
  }

  /** The squares where the waterline is not as close as it was. */
  private *movedSquares(last: Uint8Array | null) {
    const { near, width, height } = this;
    const whole = { x0: 0, z0: 0, x1: width, z1: height };
    for (const { key, x, z, ...own } of partsOf(whole)) {
      const moved = () => {
        for (let row = z; row < z + own.height; row++)
          for (let at = row * width + x; at < row * width + x + own.width; at++)
            if ((near?.[at] ?? 0) !== (last?.[at] ?? 0)) return true;
        return false;
      };
      if (moved()) yield key;
    }
  }

  private write(to: Part, squares: PaintSquares, rect: HeightRect) {
    const { first, count } = to;
    const x0 = Math.max(0, rect.x0);
    const z0 = Math.max(0, rect.z0);
    const x1 = Math.min(this.width, rect.x1);
    const z1 = Math.min(this.height, rect.z1);
    if (x0 >= x1 || z0 >= z1) return [];
    const [width, height] = [x1 - x0, z1 - z0];
    const size = width * height * PLANES;
    if (this.part.length < size) this.part = new Uint8Array(size);
    const { part, near } = this;
    const { squares: laid, planes } = this.under;
    const parts = [...partsOf({ x0, z0, x1, z1 })].map((own) => {
      const square = squares.get(own.key);
      const under = to === this.paint ? laid.get(own.key) : undefined;
      return {
        ...own,
        square: under ? withUnder(square, under, planes, own) : square,
      };
    });
    for (let layer = 0; layer < count; layer++) {
      part.fill(0, 0, size);
      for (const { square, x, z, at, ...own } of parts) {
        if (!square) continue;
        for (let n = 0; n < PLANES; n++) {
          const plane = (layer * PLANES + n) * PLANE;
          if (plane >= square.length) break;
          for (let row = 0; row < own.height; row++) {
            const from = plane + at + row * PAINT_SQUARE;
            const to = ((z - z0 + row) * width + x - x0) * PLANES + n;
            for (let i = 0; i < own.width; i++)
              part[to + i * PLANES] = square[from + i];
          }
        }
      }
      if (first + layer === this.rules?.first && near)
        for (let row = 0; row < height; row++) {
          const from = (z0 + row) * this.width + x0;
          const to = row * width * PLANES + PLANES - 1;
          for (let i = 0; i < width; i++)
            part[to + i * PLANES] = near[from + i];
        }
      this.renderer.copyTextureToTexture(
        rgba(part, width, height),
        this.texture,
        null,
        new THREE.Vector3(x0, z0, first + layer),
      );
    }
    return parts;
  }
}
