/**
 * Works out from the models what the mirror image of each indoor piece is, and compares it with
 * `image` in `src/lego/indoorPieces.json` (issue #7632).
 */

import { expect, it } from "vitest";
import {
  INDOOR_PIECES,
  type IndoorPiece,
  indoorPiece,
} from "../../src/lego/indoorPieces";
import { meshOf, partsById } from "./pieces";

/** A place on a surface, and which way that looks. */
type Spot = [number, number, number, number, number, number];
type Turned = (spot: Spot) => Spot;

/** How far apart the spots on a surface are, in elmos. */
const STEP = 4;
/** How far a spot can be from the other surface and still be on it. */
const NEAR = 6;
/** How many of the spots are looked at. */
const LOOKED_AT = 400;
/** An image is worth having if this much more of the surface fits than with the piece turned as
 *  if its halves were alike. Of all pieces, those with an image gain 0.21 or more, and the next
 *  is a stack of crates with 0.13. */
const GAIN = 0.17;

const parts = partsById();

function spotsOf(piece: IndoorPiece): Spot[] {
  const { vertices, indices } = meshOf(piece, parts);
  const spots: Spot[] = [];
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => {
      const from = indices[k + n] * 8;
      return [vertices[from], vertices[from + 1], vertices[from + 2]];
    });
    const e = b.map((v, n) => v - a[n]);
    const f = c.map((v, n) => v - a[n]);
    const normal = [
      e[1] * f[2] - e[2] * f[1],
      e[2] * f[0] - e[0] * f[2],
      e[0] * f[1] - e[1] * f[0],
    ];
    const long = Math.hypot(...normal);
    if (long < 0.002) continue;
    const sides = [e, f, b.map((v, n) => v - c[n])];
    const rows = Math.ceil(
      Math.max(...sides.map((side) => Math.hypot(...side))) / STEP,
    );
    for (let u = 0; u < rows; u++)
      for (let v = 0; v < rows - u; v++) {
        const [s, t] = [(u + 1 / 3) / rows, (v + 1 / 3) / rows];
        const at = a.map((from, n) => from + e[n] * s + f[n] * t);
        spots.push([...at, ...normal.map((n) => n / long)] as Spot);
      }
  }
  return spots;
}

const mirrored: Turned = ([x, y, z, nx, ny, nz]) => [-x, y, z, -nx, ny, nz];

const turnedBy = (degrees: number): Turned => {
  const [cos, sin] = [
    Math.cos((degrees * Math.PI) / 180),
    Math.sin((degrees * Math.PI) / 180),
  ];
  return ([x, y, z, nx, ny, nz]) => [
    ...([x * cos + z * sin, y, z * cos - x * sin] as const),
    ...([nx * cos + nz * sin, ny, nz * cos - nx * sin] as const),
  ];
};

const inverse = (degrees: number) => turnedBy(-degrees);

const cellOf = (x: number, y: number, z: number) =>
  (Math.floor(x) + 512) * 2 ** 20 +
  (Math.floor(y) + 512) * 2 ** 10 +
  (Math.floor(z) + 512);

/** The surface of a piece: the spots that are looked at, and all of them by where they are. */
interface Surface {
  looked: Spot[];
  cells: Map<number, Spot[]>;
}

function surfaceOf(piece: IndoorPiece): Surface {
  // Small parts have many spots in one place. One for each way that the surface looks is enough.
  const seen = new Set<string>();
  const all = spotsOf(piece).filter(([x, y, z, ...normal]) => {
    const half = NEAR / 2;
    const ways = normal.map((n) => Math.round(n * 2)).join();
    const key = `${cellOf(x / half, y / half, z / half)} ${ways}`;
    return !seen.has(key) && seen.add(key);
  });
  const cells = new Map<number, Spot[]>();
  for (const spot of all) {
    const cell = cellOf(spot[0] / NEAR, spot[1] / NEAR, spot[2] / NEAR);
    const there = cells.get(cell);
    if (there) there.push(spot);
    else cells.set(cell, [spot]);
  }
  const every = Math.max(1, Math.floor(all.length / LOOKED_AT));
  return { looked: all.filter((_, n) => n % every === 0), cells };
}

const STEPS = [-1, 0, 1];

/** The share of the spots of one surface that are not on another once they are `moved`. */
function off(one: Surface, moved: Turned, { cells }: Surface): number {
  const isOn = ([x, y, z, nx, ny, nz]: Spot) =>
    STEPS.some((i) =>
      STEPS.some((j) =>
        STEPS.some((k) =>
          cells
            .get(cellOf(x / NEAR + i, y / NEAR + j, z / NEAR + k))
            ?.some(
              ([ox, oy, oz, mx, my, mz]) =>
                Math.hypot(ox - x, oy - y, oz - z) < NEAR &&
                nx * mx + ny * my + nz * mz > 0.7,
            ),
        ),
      ),
    );
  const missing = one.looked.filter((spot) => !isOn(moved(spot)));
  return missing.length / one.looked.length;
}

/** How much of the mirror image of one piece and of another one that is turned do not fit. */
const apart = (one: Surface, other: Surface, turn: number) =>
  Math.max(
    off(one, (spot) => inverse(turn)(mirrored(spot)), other),
    off(other, (spot) => mirrored(turnedBy(turn)(spot)), one),
  );

/** The posts of deck edge corners stand on one of the two sides that meet there (issue #7633).
 *  The rail and the girder have to meet those beside them, so the image goes by them. */
const shape = (piece: IndoorPiece): IndoorPiece =>
  piece.name.startsWith("edge-corner-")
    ? {
        ...piece,
        parts: piece.parts.filter(({ part }) => /kerb|girder/.test(part)),
      }
    : piece;

/** Each piece about its own origin, as an image is. */
const own = new Map(
  INDOOR_PIECES.map((piece) => [
    piece.name,
    surfaceOf({ ...shape(piece), along: 0, forward: 0 }),
  ]),
);

/** How far a surface goes to each side once it is `moved`. */
function reachOf({ cells }: Surface, moved: Turned): number[] {
  const reach = [0, 1, 2].flatMap(() => [Infinity, -Infinity]);
  for (const spots of cells.values())
    for (const spot of spots) {
      const at = moved(spot);
      for (const axis of [0, 1, 2]) {
        reach[2 * axis] = Math.min(reach[2 * axis], at[axis]);
        reach[2 * axis + 1] = Math.max(reach[2 * axis + 1], at[axis]);
      }
    }
  return reach;
}

const TURNS = [0, 45, 90, 135, 180, 225, 270, 315];
const turned = [...own].flatMap(([name, surface]) =>
  TURNS.map((turn) => ({
    ...{ name, turn, surface },
    reach: reachOf(surface, turnedBy(turn)),
  })),
);

/** The piece and the turn that are most like the mirror image of a piece, if they are more so
 *  than the piece as it is. */
function measured(piece: IndoorPiece, about: Surface) {
  // A piece without an image is turned about where its feature stands.
  const feature = surfaceOf(shape(piece));
  const asItIs = apart(feature, feature, 0);
  const reach = reachOf(about, mirrored);
  let best = { misses: 1, piece: piece.name, turn: 0 };
  for (const { name, turn, surface, reach: other } of turned) {
    if (other.some((v, n) => Math.abs(v - reach[n]) > 2 * NEAR)) continue;
    const misses = apart(about, surface, turn);
    // Of two that are equally good it is the piece itself, and then the smaller turn.
    const isBetter =
      misses < best.misses - 0.01 ||
      (misses < best.misses + 0.01 &&
        name === piece.name &&
        best.piece !== piece.name);
    if (isBetter) best = { misses, piece: name, turn };
  }
  return asItIs - best.misses > GAIN ? best : null;
}

it("says for each piece what its mirror image is, as the models have it", () => {
  const wrong = INDOOR_PIECES.flatMap((piece) => {
    const about = own.get(piece.name);
    const found = about ? measured(piece, about) : null;
    const said = piece.image && {
      piece: piece.image.piece ?? piece.name,
      turn: piece.image.turn ?? 0,
    };
    const isSame =
      found?.piece === said?.piece &&
      found?.turn === said?.turn &&
      (found?.misses ?? 0) < 0.2;
    return isSame ? [] : [{ name: piece.name, found, said }];
  });
  expect(wrong).toEqual([]);
});

it("has the piece itself for the image of its image", () => {
  for (const { name, image } of INDOOR_PIECES) {
    if (!image) continue;
    const other = indoorPiece(image.piece ?? name);
    expect(other.image?.piece ?? other.name, name).toBe(name);
    // A mirror turns a turn round.
    expect(other.image?.turn, name).toBe(image.turn);
  }
});
