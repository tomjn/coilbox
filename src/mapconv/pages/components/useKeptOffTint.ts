/**
 * Where the rules of Automatic features are kept off (issue #7426) or the ground is protected
 * (#7524), as a tint on the 3D view's ground. Nothing on the ground shows either otherwise, as
 * it does for a rule that lays a material.
 */

import { useEffect, useMemo, useRef } from "react";
import type { HeightRect, MapScene3D } from "@/lib/mapScene";
import { useHeatmapSceneLayer } from "@/lib/useHeatmapLayer";
import {
  PAINT_SQUARE,
  PAINT_STEP,
  type PaintSquares,
  partsOf,
} from "../../groundPaint";

/** The most pixels along a side of the tint. All of it is sent again while a stroke is made. */
const MOST = 1024;
interface TintLook {
  colour: readonly [red: number, green: number, blue: number];
  /** Whether the area is made of whole squares of 16 elmos. The edge of a pixel is then never
   *  inside one, on a map of up to 32 by 32. */
  whole?: boolean;
}
const RULES_OFF: TintLook = { colour: [235, 64, 52] };
export const PROTECTED_LOOK: TintLook = { colour: [168, 60, 255], whole: true };
/** How much of the ground it hides where the rules are off altogether, up to 255. */
const SOLID = 130;

/** The picture of some squares, its south row first. */
export class KeptOffPicture {
  readonly pixels: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  /** The values along the sides of the map. */
  private readonly across: number;
  private readonly down: number;
  /** The values that a pixel stands for, along a side. */
  private readonly step: number;

  /** The squares as they are drawn, or null for one that a stroke has drawn a part of. */
  private readonly drawn = new Map<string, Uint8Array | null>();

  /** The sides of the map in elmos. */
  constructor(
    map: { width: number; height: number },
    { colour, whole }: TintLook = RULES_OFF,
  ) {
    const [across, down] = [map.width, map.height].map((side) =>
      Math.ceil(side / PAINT_STEP),
    );
    [this.across, this.down] = [across, down];
    const step = Math.max(1, Math.ceil(Math.max(across, down) / MOST));
    this.step = whole ? 2 ** Math.ceil(Math.log2(step)) : step;
    this.width = Math.ceil(across / this.step);
    this.height = Math.ceil(down / this.step);
    this.pixels = new Uint8ClampedArray(this.width * this.height * 4);
    for (let at = 0; at < this.pixels.length; at += 4)
      this.pixels.set(colour, at);
  }

  /** Draws a part of the squares, in values from the north west, or all that have changed. */
  draw(squares: PaintSquares, rect?: HeightRect) {
    const { drawn } = this;
    if (rect) {
      // A stroke goes on writing to its squares.
      for (const { key } of partsOf(rect)) drawn.set(key, null);
      this.drawPart(squares, rect);
      return;
    }
    for (const key of new Set([...drawn.keys(), ...squares.keys()])) {
      const square = squares.get(key);
      if (drawn.get(key) === square) continue;
      const [x0, z0] = key.split(",").map((at) => Number(at) * PAINT_SQUARE);
      const [x1, z1] = [x0 + PAINT_SQUARE, z0 + PAINT_SQUARE];
      this.drawPart(squares, { x0, z0, x1, z1 });
      if (square) drawn.set(key, square);
      else drawn.delete(key);
    }
  }

  /** A pixel is as solid as the most of what it stands for, so that a small stroke shows on a
   *  large map. */
  private drawPart(squares: PaintSquares, rect: HeightRect) {
    const { step, across, down, width, height, pixels } = this;
    const from = (at: number) => Math.max(0, Math.floor(at / step));
    const to = (at: number, most: number) =>
      Math.min(most, Math.ceil(at / step));
    const [x0, z0] = [from(rect.x0), from(rect.z0)];
    const [x1, z1] = [to(rect.x1, width), to(rect.z1, height)];
    const most = new Uint8Array(width);
    const [left, right] = [x0 * step, Math.min(across, x1 * step)];
    for (let z = z0; z < z1; z++) {
      most.fill(0);
      const last = Math.min(down, (z + 1) * step);
      for (let row = z * step; row < last; row++) {
        const line = (row % PAINT_SQUARE) * PAINT_SQUARE;
        const of = `,${Math.floor(row / PAINT_SQUARE)}`;
        for (let from = left; from < right; ) {
          const west = from - (from % PAINT_SQUARE);
          const to = Math.min(right, west + PAINT_SQUARE);
          const square = squares.get(west / PAINT_SQUARE + of);
          if (square)
            for (let column = from; column < to; column++) {
              const x = Math.floor(column / step);
              const amount = square[line + column - west];
              if (amount > most[x]) most[x] = amount;
            }
          from = to;
        }
      }
      const at = (height - 1 - z) * width;
      for (let x = x0; x < x1; x++)
        pixels[(at + x) * 4 + 3] = (most[x] * SOLID) / 255;
    }
  }
}

/** Shows the squares while they are not null. The answer is for the brush, which draws on it
 *  before the page hears of a stroke. */
export function useKeptOffTint(
  handle: MapScene3D | null,
  squares: PaintSquares | null,
  /** Of the map, in elmos. */
  width: number,
  height: number,
  look = RULES_OFF,
): Pick<NonNullable<MapScene3D["paint"]>, "show" | "drop"> {
  const layer = useHeatmapSceneLayer(handle, { onWater: true });
  const on = squares !== null && width > 0 && height > 0;
  const picture = useMemo(
    () => (on ? new KeptOffPicture({ width, height }, look) : null),
    [on, width, height, look],
  );
  const send = () => {
    if (picture)
      layer?.drawPixels(picture.pixels, picture.width, picture.height);
    else layer?.drawPixels(null, 0, 0);
  };
  const now = { squares, picture, send };
  const latest = useRef(now);
  latest.current = now;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `send` reads these
  useEffect(() => {
    if (picture && squares) picture.draw(squares);
    send();
  }, [layer, picture, squares]);
  return useMemo(
    () => ({
      show: (drawn, rect) => {
        const { picture, send } = latest.current;
        picture?.draw(drawn, rect);
        send();
      },
      drop: () => {
        const { picture, squares, send } = latest.current;
        if (squares) picture?.draw(squares);
        send();
      },
    }),
    [],
  );
}
