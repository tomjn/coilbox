/** What a panel of the indoor sheet is drawn with, and the list of panels. */

import {
  clamp,
  Field,
  makePlates,
  mix,
  type Paint,
  PPE,
  plateAt,
  type Shape,
  sd,
} from "./field";
import { MAT as M } from "./styles";

export type Canvas = ReturnType<typeof canvas>;

export interface Panel {
  /** Size in elmos. */
  w: number;
  h: number;
  mat: number;
  /** Its left and right ends match, so that a part can run on past them. */
  repeats: boolean;
  draw?: (c: Canvas) => void;
}

function canvas(w: number, h: number) {
  const f = new Field(w * PPE, h * PPE);
  const up = (
    shape: Shape,
    height = 1,
    bevel = 0.8,
    mat?: number,
    more: Paint = {},
  ) => f.paint(shape, { h: height, bevel, mat, ...more });
  return {
    f,
    w,
    h,
    each: f.each.bind(f),
    /** Another material at one pixel, over any seam there. */
    lay: (k: number, mat: number) => {
      f.M[k] = mat;
      f.seam[k] = 0;
      f.leanX[k] = 0;
      f.leanY[k] = 0;
    },
    p: (shape: Shape, o: Paint) => f.paint(shape, o),
    /** A seam between two plates. */
    groove: (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      wide = 0.5,
      deep = 0.5,
    ) =>
      f.paint(
        sd.capsule(x1, y1, x2, y2, wide),
        { h: -deep, bevel: wide },
        true,
      ),
    bolt: (cx: number, cy: number, r = 1.1, mat?: number) =>
      f.paint(sd.circle(cx, cy, r), { h: 0.3, bevel: r, round: true, mat }),
    up,
    down: (
      shape: Shape,
      deep = 1,
      bevel = 0.8,
      mat?: number,
      more: Paint = {},
    ) => up(shape, -deep, bevel, mat, more),
    glow: (shape: Shape, mat: number, glow = 1, height = 0.3) =>
      f.paint(shape, { h: height, bevel: 0.6, round: true, mat, glow }),
  };
}

/** The relief, materials and glow of a panel. */
export function drawPanel({ w, h, mat, draw }: Panel): Field {
  const c = canvas(w, h);
  c.f.M.fill(mat);
  draw?.(c);
  return c.f;
}

/** Adds panels to `to`. The name of a panel is part of each LEGO part, so it cannot change. */
export function panelList(to: Map<string, Panel>) {
  const add =
    (repeats: boolean) =>
    (
      name: string,
      w: number,
      h: number,
      mat: number,
      draw?: (c: Canvas) => void,
    ) => {
      if (to.has(name)) throw new Error(`two panels are called ${name}`);
      to.set(name, { w, h, mat, repeats, draw });
    };
  return { panel: add(false), tiled: add(true) };
}

/** A raised border round the panel. */
export const frame = (c: Canvas, t = 2, h = 0.8, mat?: number) =>
  c.up(
    sd.sub(
      sd.box(c.w / 2, c.h / 2, c.w / 2, c.h / 2),
      sd.box(c.w / 2, c.h / 2, c.w / 2 - t, c.h / 2 - t, 1),
    ),
    h,
    0.8,
    mat,
  );

/** Splits the panel into plates of uneven size and height. */
export function plating(
  c: Canvas,
  seed: number,
  o: {
    area: number;
    minW: number;
    step: number;
    depth: number;
    tint: number;
    diag?: number;
    seam?: number;
  },
): void {
  const plates = makePlates(seed, [-8, -8, c.w + 8, c.h + 8], {
    maxArea: o.area,
    minW: o.minW,
    diag: o.diag ?? 0.75,
    snap: 4,
  });
  const seam = o.seam ?? 0.7;
  c.each((x, y, k) => {
    const { plate, d } = plateAt(plates, x, y);
    c.f.H[k] += plate.step * o.step - (1 - clamp(d / seam)) * o.depth;
    c.f.T[k] = (plate.tint - 0.5) * o.tint;
    if (d < seam) c.f.seam[k] = 1;
  });
}

/** `n` bolts in a row, from the first place to the second. One bolt is in the middle. */
export function boltRow(
  c: Canvas,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  n: number,
  mat?: number,
): void {
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    c.bolt(mix(x0, x1, t), mix(y0, y1, t), 1, mat);
  }
}

/** Hazard stripes: black over a yellow band. `lean` is how far a stripe goes to the right
 *  from the bottom of the band to its top. */
export function stripes(
  c: Canvas,
  band: Shape,
  o: {
    top: number;
    bottom: number;
    from: number;
    to: number;
    every: number;
    wide: number;
    lean: number;
  },
): void {
  c.p(band, { mat: M.hazard });
  for (let x = o.from; x < o.to; x += o.every)
    c.p(
      sd.and(
        band,
        sd.poly([
          [x, o.bottom],
          [x + o.lean, o.top],
          [x + o.lean + o.wide, o.top],
          [x + o.wide, o.bottom],
        ]),
      ),
      { mat: M.black },
    );
}
