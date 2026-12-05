/**
 * Persepolis's street furniture, shared by the map and the model package.
 * Every model is drawn in elmos and scaled to world units at SCALE.
 */
import type * as THREE from "three";
import {
  at,
  type Builder,
  box,
  type Kind,
  shaft,
} from "../../src/conquest/galaxy3d/landmarks/kit";
import { column, round } from "../../src/conquest/galaxy3d/towns3d/parts";
import { built } from "./townkit";

type Rgb = [number, number, number];

/** Elmos per conquest world unit. */
export const SCALE = 512;
export const BOLLARD_STEP = 16;
export const BOLLARD_GAP = 35;
export const BOLLARD_H = 10;

/** What stands along a row of bollards. */
export type RowStyle =
  | "bollards"
  | "railing"
  | "cabinet"
  | "mailbox"
  | "shelter"
  | "kiosk";
export interface Row {
  alongX: boolean;
  len: number;
  style?: RowStyle;
  /** Painted yellow, beside a start square. */
  yellow?: boolean;
}

const e = 1 / SCALE;
/** A box `w` by `d` from `y0` to `y1` round `cx, cz`, in elmos. */
const slab = (w: number, d: number, y0: number, y1: number, cx = 0, cz = 0) =>
  box(w * e, (y1 - y0) * e, d * e).translate(cx * e, y0 * e, cz * e);
/** An octagon of radius `r` round `cx, cz`, in world units for column(). */
const octagon = (cx: number, cz: number, r: number): [number, number][] =>
  Array.from({ length: 8 }, (_, s): [number, number] => {
    const a = (s / 8) * 2 * Math.PI + Math.PI / 8;
    return [(cx + r * Math.cos(a)) * e, (cz + r * Math.sin(a)) * e];
  });
const paint = (kind: Kind = 8) => ({ kind, clean: true });
const origin = at(0, 0, 0);

/**
 * Where a row's posts stand, along it from its middle. A block's long sides
 * run past its corners and carry a post on each, and its short sides keep the
 * same gap to those corner posts. A ring row has the gap a short side has.
 */
export function postsAlong(len: number, corners: boolean): number[] {
  const span = corners ? len - BOLLARD_STEP : len + 2 * BOLLARD_STEP;
  const gaps = Math.round(span / BOLLARD_GAP);
  const gap = span / gaps;
  const out: number[] = [];
  for (let k = corners ? 0 : 1; k <= (corners ? gaps : gaps - 1); k++)
    out.push(-span / 2 + k * gap);
  return out;
}

/**
 * A row. A bollard is a steel octagon with a pale cap, yellow with a dark cap
 * beside a start square. A railing is thinner posts carrying two rails. A
 * cabinet, a mailbox or a bus shelter stands in a bollard row in place of the
 * posts it would touch. A kiosk is a row of its own, with no posts.
 */
export function rowModel(row: Row, posts: number[]): THREE.BufferGeometry {
  const style = row.style ?? "bollards";
  const along = (v: number): [number, number] => (row.alongX ? [v, 0] : [0, v]);
  /** A box `l` along the row, `w` across it, from `y` up `h`, its middle `v` along the row and `u` across it. */
  const bar = (
    b: Builder,
    v: number,
    l: number,
    w: number,
    h: number,
    y: number,
    colour: Rgb,
    u = 0,
  ) => {
    const [cx, cz] = row.alongX ? [v, u] : [u, v];
    b.add(
      slab(row.alongX ? l : w, row.alongX ? w : l, y, y + h, cx, cz),
      colour,
      origin,
      paint(),
    );
  };
  const [body, cap] = row.yellow
    ? ([
        [206, 168, 44],
        [36, 36, 38],
      ] as Rgb[])
    : ([
        [62, 64, 68],
        [214, 208, 190],
      ] as Rgb[]);
  return built((b) => {
    if (style === "kiosk") {
      // Two-sided, so it needs no facing: a cream booth on a plinth with a
      // teal base band, a serving window and counter on each long side under
      // a striped awning, a pale roof and a teal sign along its ridge.
      const teal: Rgb = [44, 138, 146];
      bar(b, 0, 42, 16, 1.5, 0, [150, 150, 146]);
      bar(b, 0, 40, 14, 19.5, 1.5, [226, 218, 198]);
      bar(b, 0, 40.6, 14.6, 3, 1.5, teal);
      bar(b, 0, 30, 14.8, 6, 10, [78, 104, 118]);
      bar(b, 0, 32, 17, 1, 9, teal);
      bar(b, 0, 44, 20, 1.6, 21, [214, 214, 208]);
      bar(b, 0, 30, 3, 5, 22.6, teal);
      bar(b, 0, 26, 3.4, 2, 24, [238, 232, 210]);
      for (const side of [-1, 1])
        for (let k = 0; k < 8; k++) {
          const [cx] = along(-18 + 2.25 + k * 4.5);
          // A flat awning from the booth's wall out 7, in two steps so it falls outward.
          const colour: Rgb = k % 2 === 0 ? [238, 234, 224] : teal;
          b.add(
            slab(4.5, 4, 15.6, 16.4, cx, side * 9),
            colour,
            origin,
            paint(),
          );
          b.add(
            slab(4.5, 3.4, 14.8, 15.6, cx, side * 12.3),
            colour,
            origin,
            paint(),
          );
        }
      return;
    }
    if (style === "railing") {
      const colour: Rgb = row.yellow ? [206, 168, 44] : [138, 142, 146];
      for (const v of posts) {
        const [cx, cz] = along(v);
        b.add(
          column(octagon(cx, cz, 1.4), 0, (BOLLARD_H + 1) * e),
          colour,
          origin,
          paint(12),
        );
      }
      const [first, last] = [posts[0], posts[posts.length - 1]];
      for (const y of [5, BOLLARD_H - 0.5])
        bar(b, (first + last) / 2, last - first + 3, 1.6, 1.6, y, colour);
      return;
    }
    // A cabinet a fifth of the way along, a mailbox past the middle, a shelter further on.
    const thing =
      style === "cabinet"
        ? { v: -row.len * 0.2, half: 8 }
        : style === "mailbox"
          ? { v: row.len * 0.15, half: 4 }
          : style === "shelter"
            ? { v: row.len * 0.25, half: 22 }
            : null;
    const at0 = thing
      ? posts.reduce(
          (a, p) => (Math.abs(p - thing.v) < Math.abs(a - thing.v) ? p : a),
          posts[0],
        )
      : 0;
    for (const v of posts) {
      if (thing && Math.abs(v - at0) < thing.half + 6) continue;
      const [cx, cz] = along(v);
      b.add(
        column(octagon(cx, cz, 2.5), 0, (BOLLARD_H - 2) * e),
        body,
        origin,
        paint(),
      );
      b.add(
        column(
          octagon(cx, cz, 2.5),
          (BOLLARD_H - 2) * e,
          BOLLARD_H * e,
          octagon(cx, cz, 1.8),
        ),
        cap,
        origin,
        paint(),
      );
    }
    if (style === "cabinet") {
      // A green-grey utility cabinet with a darker lid.
      bar(b, at0, 16, 9, 13, 0, [104, 118, 108]);
      bar(b, at0, 17, 10, 1.2, 13, [66, 74, 70]);
    } else if (style === "mailbox") {
      // A red pillar box on a dark plinth, under a rounded cap.
      const [cx, cz] = along(at0);
      b.add(
        shaft(4.2 * e, 4.2 * e, 1 * e, 12),
        [40, 40, 42],
        at(cx * e, 0, cz * e),
        paint(),
      );
      b.add(
        shaft(3.6 * e, 3.6 * e, 11 * e, 12),
        [172, 36, 32],
        at(cx * e, 0, cz * e),
        paint(9),
      );
      b.add(
        shaft(3.9 * e, 1.2 * e, 2.6 * e, 12),
        [160, 32, 30],
        at(cx * e, 11 * e, cz * e),
        paint(9),
      );
    } else if (style === "shelter") {
      // A bus shelter, open both ways: four posts, a dark roof, glass at
      // each end, an advert panel at one, and a bench.
      for (const dv of [-20, 20])
        for (const du of [-5, 5]) {
          const [cx, cz] = row.alongX ? [at0 + dv, du] : [du, at0 + dv];
          b.add(
            column(octagon(cx, cz, 0.9), 0, 20 * e),
            [150, 154, 158],
            origin,
            paint(12),
          );
        }
      bar(b, at0, 46, 14, 1.6, 20, [64, 70, 76]);
      bar(b, at0 - 20, 0.8, 9, 15, 3, [150, 186, 204]);
      bar(b, at0 + 20, 1.2, 9, 15, 3, [224, 204, 132]);
      bar(b, at0, 30, 4, 1.4, 5, [124, 98, 72]);
      for (const dv of [-12, 12]) bar(b, at0 + dv, 1.5, 3, 5, 0, [90, 92, 96]);
    }
  });
}

/** A street lamp, its arm reaching along `dx, dz`, out past the bollards. */
export function lampModel(dx: number, dz: number): THREE.BufferGeometry {
  return built((b) => {
    b.add(column(octagon(0, 0, 1.5), 0, 2 * e), [52, 54, 58], origin, paint());
    b.add(
      column(octagon(0, 0, 1.1), 2 * e, 40 * e, octagon(0, 0, 0.8)),
      [92, 96, 102],
      origin,
      paint(12),
    );
    // The arm, out past the bollards, and the lamp hanging from its end.
    const ax = dx * 8;
    const az = dz * 8;
    b.add(
      slab(dx ? 16 : 1.4, dz ? 16 : 1.4, 39, 40.4, ax, az),
      [92, 96, 102],
      origin,
      paint(12),
    );
    b.add(
      slab(dx ? 7 : 3.6, dz ? 7 : 3.6, 37, 39, dx * 15, dz * 15),
      [236, 228, 196],
      origin,
      paint(),
    );
    // The lit panel under the housing.
    b.glow(
      slab(dx ? 6 : 3, dz ? 6 : 3, 36.6, 37, dx * 15, dz * 15),
      [255, 236, 190],
      origin,
      1.2,
    );
  });
}

/** A traffic signal, its arm reaching along x by `dx`. */
export function signalModel(dx: number): THREE.BufferGeometry {
  return built((b) => {
    b.add(
      column(octagon(0, 0, 1.8), 0, 34 * e, octagon(0, 0, 1.4)),
      [58, 62, 66],
      origin,
      paint(12),
    );
    b.add(slab(44, 1.6, 30, 31.6, dx * 22, 0), [58, 62, 66], origin, paint(12));
    // Two signal heads, one over the near lane and one at the arm's end,
    // their lenses showing on both faces.
    for (const along of [20, 40]) {
      const x = dx * along;
      b.add(slab(3, 3, 20.5, 30, x, 0), [30, 32, 34], origin, paint());
      for (const [y, colour] of [
        [27.5, [208, 44, 34]],
        [25, [226, 164, 32]],
        [22.5, [44, 184, 84]],
      ] as [number, Rgb][])
        b.glow(slab(2.2, 3.4, y - 1, y + 1, x, 0), colour, origin, 1.2);
    }
  });
}

/** A street tree in the planet's `leaves` colour. */
export function treeModel(leaves: Rgb): THREE.BufferGeometry {
  return built((b) => {
    b.add(shaft(1.3 * e, 1 * e, 14 * e, 8), [86, 70, 56], origin, paint(7));
    // A tall thin spindle of leaves, widest a third of the way up.
    b.add(
      column(
        round(6 * e, 6 * e, 10),
        10 * e,
        22 * e,
        round(10 * e, 10 * e, 10),
      ),
      leaves,
      origin,
      paint(7),
    );
    b.add(
      column(
        round(10 * e, 10 * e, 10),
        22 * e,
        48 * e,
        round(2 * e, 2 * e, 10),
      ),
      leaves,
      origin,
      paint(7),
    );
  });
}
