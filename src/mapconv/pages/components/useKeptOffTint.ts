/**
 * Where the rules of Automatic features are kept off, as a tint on the 3D view's ground (issue
 * #7426). Nothing on the ground shows it otherwise, as it does for a rule that lays a material.
 */

import { useEffect, useMemo, useRef } from "react";
import type { HeightRect, MapScene3D } from "@/lib/mapScene";
import { useHeatmapSceneLayer } from "@/lib/useHeatmapLayer";
import { PAINT_SQUARE, PAINT_STEP, type PaintSquares } from "../../groundPaint";

/** The most pixels along a side of the tint. All of it is sent again while a stroke is made. */
const MOST = 1024;
const COLOUR = [235, 64, 52] as const;
/** How much of the ground it hides where the rules are off altogether, up to 255. */
const SOLID = 130;

/** The picture of some squares, its south row first. */
export class KeptOffPicture {
  readonly pixels: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  /** The values that a pixel stands for, along a side. */
  private readonly step: number;

  /** The sides of the map in elmos. */
  constructor(map: { width: number; height: number }) {
    const [across, down] = [map.width, map.height].map((side) =>
      Math.ceil(side / PAINT_STEP),
    );
    this.step = Math.max(1, Math.ceil(Math.max(across, down) / MOST));
    this.width = Math.ceil(across / this.step);
    this.height = Math.ceil(down / this.step);
    this.pixels = new Uint8ClampedArray(this.width * this.height * 4);
    for (let at = 0; at < this.pixels.length; at += 4)
      this.pixels.set(COLOUR, at);
  }

  /** Draws a part of the squares, in values from the north west, or all of them. */
  draw(squares: PaintSquares, rect?: HeightRect) {
    const { step, width, height, pixels } = this;
    const from = (at: number) => Math.max(0, Math.floor(at / step));
    const to = (at: number, most: number) =>
      Math.min(most, Math.ceil(at / step));
    const [x0, z0] = rect ? [from(rect.x0), from(rect.z0)] : [0, 0];
    const [x1, z1] = rect
      ? [to(rect.x1, width), to(rect.z1, height)]
      : [width, height];
    const middle = Math.floor(step / 2);
    for (let z = z0; z < z1; z++) {
      const row = z * step + middle;
      const line = (row % PAINT_SQUARE) * PAINT_SQUARE;
      const across = `,${Math.floor(row / PAINT_SQUARE)}`;
      let square: Uint8Array | undefined;
      let of = -1;
      for (let x = x0; x < x1; x++) {
        const column = x * step + middle;
        const next = Math.floor(column / PAINT_SQUARE);
        if (next !== of) {
          of = next;
          square = squares.get(next + across);
        }
        const amount = square?.[line + (column % PAINT_SQUARE)] ?? 0;
        pixels[((height - 1 - z) * width + x) * 4 + 3] = (amount * SOLID) / 255;
      }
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
): Pick<NonNullable<MapScene3D["paint"]>, "show" | "drop"> {
  const layer = useHeatmapSceneLayer(handle, { onWater: true });
  const on = squares !== null && width > 0 && height > 0;
  const picture = useMemo(
    () => (on ? new KeptOffPicture({ width, height }) : null),
    [on, width, height],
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
