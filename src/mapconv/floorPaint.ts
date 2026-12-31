/**
 * The paint on the floors of rooms (issue #7505): what each marking comes to as strokes and filled
 * shapes on the map. Rust draws those and knows nothing of parking bays or letters.
 *
 * A marking has its own axes: `u` goes along it, to the right of someone who reads it, and `v`
 * goes down the text. Nothing here is flipped for a mirrored copy but what `flip` says, so a
 * number can be read in every copy.
 */

import { letterLines } from "@/lego/indoor/letters";
import type { FloorMark } from "./mapDoc";

export const PAINTS = ["white", "yellow"] as const;
export type PaintColour = (typeof PAINTS)[number];

type Place = [number, number];

/** A line of paint with round ends, or a filled shape with sharp corners. */
export type FloorPaint =
  | { line: Place[]; wide: number; colour: PaintColour }
  | { fill: Place[]; colour: PaintColour };

/** The markings that this version knows. One of another kind stays in the file and paints nothing. */
export const MARKS = [
  ...(["bays", "lane", "arrows", "chevrons", "stripes"] as const),
  ...(["code", "emblem", "border", "landing"] as const),
];
export type MarkKind = (typeof MARKS)[number];

/** How wide a line is, in elmos. The thin ones are those of a clean style. */
export const LINE = 7;
export const THIN = 4;

/** The size of a marking where its own fields do not say. `long` goes along it. */
const SIZES: Record<MarkKind, { long: number; wide: number }> = {
  bays: { long: 192, wide: 192 },
  lane: { long: 256, wide: 96 },
  arrows: { long: 256, wide: 40 },
  chevrons: { long: 72, wide: 72 },
  stripes: { long: 96, wide: 40 },
  code: { long: 0, wide: 72 },
  emblem: { long: 144, wide: 144 },
  border: { long: 256, wide: 256 },
  landing: { long: 384, wide: 384 },
};
/** Between two bays, in elmos. */
export const BAY_GAP = 32;

/** The box of a sign in `letters.ts`, and the part of it that the lines fill. */
const SIGN = { wide: 24, high: 26, middle: 18, pen: 5 };

export const markSize = (mark: FloorMark) => {
  const usual = SIZES[mark.is as MarkKind] ?? { long: 0, wide: 0 };
  return { long: mark.long ?? usual.long, wide: mark.wide ?? usual.wide };
};

/** The colour of a marking that says none. An emblem has both. */
const USUAL: Partial<Record<MarkKind, PaintColour>> = {
  ...{ bays: "yellow", lane: "yellow", arrows: "white", chevrons: "yellow" },
  ...{ stripes: "yellow", code: "white", border: "yellow", landing: "yellow" },
};

/** The colour of a marking, or undefined for one that has no choice of it. */
export const colourOfMark = (mark: FloorMark): PaintColour | undefined => {
  const usual = USUAL[mark.is as MarkKind];
  return usual && (PAINTS.find((one) => one === mark.colour) ?? usual);
};

/** The paint of one marking. */
export function paintFor(mark: FloorMark, line = LINE): FloorPaint[] {
  const { long, wide } = markSize(mark);
  const angle = (mark.turn * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const side = mark.flip ? -1 : 1;
  /** A place of the marking on the map. */
  const at = (u: number, v: number): Place => [
    mark.x + u * c - v * s,
    mark.z + u * s + v * c,
  ];
  const all = (places: readonly Place[]) => places.map(([u, v]) => at(u, v));
  const lines = (
    places: readonly Place[],
    colour: PaintColour,
    width = line,
  ): FloorPaint => ({ line: all(places), wide: width, colour });
  const fill = (places: readonly Place[], colour: PaintColour): FloorPaint => ({
    fill: all(places),
    colour,
  });
  const ring = (radius: number, colour: PaintColour, width = line) =>
    lines(circle(radius), colour, width);
  // A sign on the far side of a room would stand on its head for a player who looks north.
  const upright = c < -0.01 ? -1 : 1;
  const sign = (
    text: string,
    u: number,
    v: number,
    high: number,
    colour: PaintColour = "white",
  ) =>
    signOn(text, u, v, high * upright).map((one) =>
      lines(one, colour, (high / SIGN.high) * SIGN.pen),
    );
  const count = Math.max(1, Math.round(mark.count ?? 1));
  const colour = colourOfMark(mark) ?? "white";

  switch (mark.is) {
    case "bays": {
      // Open at the end that one drives in by. The numbers go up in the direction that they are read
      // in, also in a mirrored copy, where the row itself lies the other way round.
      const step = long + BAY_GAP;
      const first = Number.parseInt(mark.text ?? "1", 10) || 1;
      return Array.from({ length: count }, (_, n) => {
        const u = (n - (count - 1) / 2) * step * upright;
        const [a, b] = [u - long / 2, u + long / 2];
        const outline: Place[] = [
          ...([
            [a, wide / 2],
            [a, -wide / 2],
          ] satisfies Place[]),
          ...([
            [b, -wide / 2],
            [b, wide / 2],
          ] satisfies Place[]),
        ];
        const text = String(first + n).padStart(2, "0");
        return [lines(outline, colour), ...sign(text, u, -wide / 6, 72)];
      }).flat();
    }
    case "lane": {
      return [-1, 1].map((edge) =>
        lines(
          [
            [-long / 2, (edge * wide) / 2],
            [long / 2, (edge * wide) / 2],
          ],
          colour,
        ),
      );
    }
    case "arrows": {
      const half = wide / 2;
      return Array.from({ length: count }, (_, n) => {
        const u = ((n + 0.5) / count - 0.5) * long;
        return fill(
          [
            [u - 28, -half * 0.42],
            [u + 4, -half * 0.42],
            [u + 4, -half],
            [u + 30, 0],
            [u + 4, half],
            [u + 4, half * 0.42],
            [u - 28, half * 0.42],
          ],
          colour,
        );
      });
    }
    case "chevrons": {
      const thick = 14;
      const step = 26;
      const number = Math.max(1, Math.floor(long / step));
      const point = Math.min(wide / 2, 24);
      return Array.from({ length: number }, (_, n) => {
        const u = (n - (number - 1) / 2) * step - point / 2;
        return fill(
          [
            [u - thick / 2, -wide / 2],
            [u + thick / 2, -wide / 2],
            [u + thick / 2 + point, 0],
            [u + thick / 2, wide / 2],
            [u - thick / 2, wide / 2],
            [u - thick / 2 + point, 0],
          ],
          colour,
        );
      });
    }
    case "stripes": {
      // As wide as the gaps between them, and cut off at both ends of the band.
      const number = Math.max(2, Math.round(long / 32));
      const step = long / number;
      const lean = wide * side;
      return Array.from({ length: number + 3 }, (_, n) => {
        const u = (n - 1.5 - number / 2) * step;
        const all: Place[] = [
          [u + lean / 2, -wide / 2],
          [u + step / 2 + lean / 2, -wide / 2],
          [u + step / 2 - lean / 2, wide / 2],
          [u - lean / 2, wide / 2],
        ];
        return cutTo(all, long / 2);
      }).flatMap((all) => (all.length < 3 ? [] : [fill(all, colour)]));
    }
    case "code":
      return sign(mark.text ?? "", 0, 0, wide, colour);
    case "emblem": {
      // Three bars of a chevron in a ring. It belongs to no army and to no other game.
      const radius = long / 2 - line;
      const bar = radius * 0.6;
      return [
        ring(radius, "white"),
        ...[0, 1, 2].map((n) => {
          const v = (n - 1) * radius * 0.36 + radius * 0.06;
          return lines(
            [
              [-bar, v + bar * 0.3],
              [0, v - bar * 0.3],
              [bar, v + bar * 0.3],
            ],
            n === 0 ? "yellow" : "white",
            radius * 0.16,
          );
        }),
      ];
    }
    case "border": {
      const corners = (mark.corners ?? []).map(({ x, z }): Place => [x, z]);
      if (corners.length < 3) return [];
      return [
        {
          line: [...corners, corners[0]],
          ...{ wide: line, colour },
        },
      ];
    }
    case "landing": {
      const radius = long / 2 - line;
      const [near, far] = [radius - 10, radius - 52];
      const turned = (u: number, v: number, quarter: number): Place => {
        const by = (quarter * Math.PI) / 2;
        return [
          u * Math.cos(by) - v * Math.sin(by),
          u * Math.sin(by) + v * Math.cos(by),
        ];
      };
      return [
        ring(radius, colour, line * 1.6),
        ring(radius / 2, "white"),
        ...[0, 1, 2, 3].map((n) =>
          fill(
            [turned(-22, -near, n), turned(22, -near, n), turned(0, -far, n)],
            "white",
          ),
        ),
        ...sign(mark.text ?? "", 0, 0, Math.min(96, radius * 0.6)),
      ];
    }
    default:
      return [];
  }
}

/** A circle as a closed line. Its corners are too flat to see. */
function circle(radius: number): Place[] {
  const parts = Math.max(24, Math.ceil(radius / 3));
  return Array.from({ length: parts + 1 }, (_, n) => {
    const by = ((n % parts) / parts) * 2 * Math.PI;
    return [radius * Math.cos(by), radius * Math.sin(by)];
  });
}

/** What is left of a shape between `-half` and `half` along the marking. */
function cutTo(shape: Place[], half: number): Place[] {
  return [1, -1].reduce<Place[]>(
    (all, way) =>
      all.flatMap((a, n) => {
        const b = all[(n + 1) % all.length];
        const [past, next] = [a[0] * way - half, b[0] * way - half];
        const kept: Place[] = past <= 0 ? [a] : [];
        if (past < 0 !== next < 0 && past !== next) {
          const t = past / (past - next);
          kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
        return kept;
      }),
    shape,
  );
}

/** The digits in the box of the letters, with the same cut corners. The ones of `letters.ts` are
 *  those of a counter. */
const DIGITS: readonly (readonly (readonly Place[])[])[] = [
  [
    [
      ...([
        [10, 5],
        [14, 5],
        [19, 10],
        [19, 26],
        [14, 31],
      ] satisfies Place[]),
      ...([
        [10, 31],
        [5, 26],
        [5, 10],
        [10, 5],
      ] satisfies Place[]),
    ],
  ],
  [
    [
      [7, 10],
      [12, 5],
      [12, 31],
    ],
    [
      [7, 31],
      [17, 31],
    ],
  ],
  [
    [
      [5, 9],
      [9, 5],
      [15, 5],
      [19, 9],
      [19, 14],
      [5, 31],
      [19, 31],
    ],
  ],
  [
    [
      ...([
        [5, 5],
        [19, 5],
        [12, 15],
        [15, 15],
        [19, 19],
      ] satisfies Place[]),
      ...([
        [19, 27],
        [15, 31],
        [9, 31],
        [5, 27],
      ] satisfies Place[]),
    ],
  ],
  [
    [
      [16, 31],
      [16, 5],
      [5, 23],
      [20, 23],
    ],
  ],
  [
    [
      ...([
        [19, 5],
        [6, 5],
        [5, 17],
        [15, 17],
        [19, 21],
      ] satisfies Place[]),
      ...([
        [19, 27],
        [15, 31],
        [9, 31],
        [5, 27],
      ] satisfies Place[]),
    ],
  ],
  [
    [
      ...([
        [17, 5],
        [10, 5],
        [5, 12],
        [5, 27],
        [9, 31],
      ] satisfies Place[]),
      ...([
        [15, 31],
        [19, 27],
        [19, 21],
        [15, 17],
        [5, 17],
      ] satisfies Place[]),
    ],
  ],
  [
    [
      [5, 5],
      [19, 5],
      [10, 31],
    ],
  ],
  [
    [
      ...([
        [9, 17],
        [5, 13],
        [5, 9],
        [9, 5],
        [15, 5],
        [19, 9],
      ] satisfies Place[]),
      ...([
        [19, 13],
        [15, 17],
        [9, 17],
        [5, 21],
        [5, 27],
      ] satisfies Place[]),
      ...([
        [9, 31],
        [15, 31],
        [19, 27],
        [19, 21],
        [15, 17],
      ] satisfies Place[]),
    ],
  ],
  [
    [
      ...([
        [7, 31],
        [14, 31],
        [19, 24],
        [19, 9],
        [15, 5],
      ] satisfies Place[]),
      ...([
        [9, 5],
        [5, 9],
        [5, 15],
        [9, 19],
        [19, 19],
      ] satisfies Place[]),
    ],
  ],
];

/** The lines of a text round a place, `high` elmos high. */
function signOn(text: string, u: number, v: number, high: number): Place[][] {
  const size = high / SIGN.high;
  return [...text.toLowerCase()].flatMap((one, n, { length }) =>
    (DIGITS[Number(one)] ?? letterLines(one)).map((line) =>
      line.map(
        ([x, y]): Place => [
          u + (x - SIGN.wide / 2 + (n - (length - 1) / 2) * SIGN.wide) * size,
          v + (y - SIGN.middle) * size,
        ],
      ),
    ),
  );
}
