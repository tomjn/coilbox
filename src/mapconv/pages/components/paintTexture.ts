/**
 * The texture that paints the ground of the 3D view (issue #7360): how much there is of each
 * material for every 4 elmos of the map. A layer has four materials.
 *
 * On a map of 32 by 32 units a layer takes 64 MB of the graphics card. The page keeps only the
 * squares that have paint, so what changes is written from those, and the texture has nothing
 * else until then.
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

/** The materials in one layer. */
export const PLANES = 4;

const rgba = (data: Uint8Array | null, width: number, height: number) =>
  new THREE.DataTexture(
    data as Uint8Array<ArrayBuffer> | null,
    width,
    height,
    THREE.RGBAFormat,
  );

export class PaintTexture {
  readonly texture: THREE.DataArrayTexture;
  private readonly width: number;
  private readonly height: number;
  /** What the texture has. A square that a stroke has drawn on is not here. */
  private held: PaintSquares = NO_PAINT.squares;
  /** The squares that a stroke has drawn on since the page's were laid. */
  private readonly drawn = new Set<string>();
  /** Holds what is written while it is sent. */
  private part = new Uint8Array();

  constructor(
    /** In elmos. */
    map: { width: number; height: number },
    readonly layers: number,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    this.width = Math.ceil(map.width / PAINT_STEP);
    this.height = Math.ceil(map.height / PAINT_STEP);
    const { width, height } = this;
    this.texture = new THREE.DataArrayTexture(null, width, height, layers);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    // The room is made without anything to put there, and that starts out as 0.
    this.texture.source.dataReady = false;
    this.texture.needsUpdate = true;
  }

  /** Shows these squares, whatever {@link show} has put there since the last ones. */
  lay(squares: PaintSquares) {
    const { held, drawn } = this;
    for (const key of new Set([...held.keys(), ...squares.keys(), ...drawn])) {
      if (held.get(key) === squares.get(key) && !drawn.has(key)) continue;
      const [column, row] = key.split(",").map(Number);
      const [x0, z0] = [column * PAINT_SQUARE, row * PAINT_SQUARE];
      const rect = { x0, z0, x1: x0 + PAINT_SQUARE, z1: z0 + PAINT_SQUARE };
      this.write(squares, rect);
    }
    this.held = squares;
    drawn.clear();
  }

  /** Shows one part of these squares, in values from the north west. */
  show(squares: PaintSquares, rect: HeightRect) {
    for (const { key } of this.write(squares, rect)) this.drawn.add(key);
  }

  dispose() {
    this.texture.dispose();
  }

  private write(squares: PaintSquares, rect: HeightRect) {
    const x0 = Math.max(0, rect.x0);
    const z0 = Math.max(0, rect.z0);
    const x1 = Math.min(this.width, rect.x1);
    const z1 = Math.min(this.height, rect.z1);
    if (x0 >= x1 || z0 >= z1) return [];
    const [width, height] = [x1 - x0, z1 - z0];
    const size = width * height * PLANES;
    if (this.part.length < size) this.part = new Uint8Array(size);
    const { part } = this;
    const parts = [...partsOf({ x0, z0, x1, z1 })];
    for (let layer = 0; layer < this.layers; layer++) {
      part.fill(0, 0, size);
      for (const { key, x, z, at, ...own } of parts) {
        const square = squares.get(key);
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
      this.renderer.copyTextureToTexture(
        rgba(part, width, height),
        this.texture,
        null,
        new THREE.Vector3(x0, z0, layer),
      );
    }
    return parts;
  }
}
