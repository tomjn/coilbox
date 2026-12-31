/** Letters, digits, an arrow and chevrons, as paint on a floor plate. The strokes are
 *  coilbox's own and not from a font. */

import { type Panel, panelList } from "./canvas";
import { type Point, sd } from "./field";
import { MAT as M } from "./styles";

export const SIGN_PANELS = new Map<string, Panel>();
const { panel } = panelList(SIGN_PANELS);

/** Half the width of a stroke. */
const PEN = 1.9;

/** Which of the seven bars of a counter each digit lights. */
const DIGITS = [
  "abcdef",
  "bc",
  "abged",
  "abgcd",
  "fgbc",
  "afgcd",
  "afgedc",
  "abc",
  "abcdefg",
  "abfgcd",
];
const BARS: Record<string, readonly [number, number, number, number]> = {
  a: [6, 5, 18, 5],
  b: [19, 7, 19, 16],
  c: [19, 20, 19, 29],
  d: [6, 31, 18, 31],
  e: [5, 20, 5, 29],
  f: [5, 7, 5, 16],
  g: [7, 18, 17, 18],
};
DIGITS.forEach((bars, n) => {
  panel(`digit-${n}`, 24, 36, M.floorD, (c) => {
    for (const bar of bars)
      c.p(sd.capsule(...BARS[bar], PEN), { mat: M.white });
  });
});

/** The strokes of each letter, each a line through these places. Round letters have cut
 *  corners. */
const LETTERS: Record<string, readonly (readonly Point[])[]> = {
  a: [
    [
      [5, 31],
      [5, 10],
      [10, 5],
      [14, 5],
      [19, 10],
      [19, 31],
    ],
    [
      [5, 20],
      [19, 20],
    ],
  ],
  b: [
    [
      [5, 18],
      [5, 5],
      [14, 5],
      [18, 9],
      [18, 14],
      [14, 18],
      [5, 18],
      [5, 31],
      [15, 31],
      [19, 27],
      [19, 22],
      [15, 18],
    ],
  ],
  c: [
    [
      [19, 10],
      [14, 5],
      [10, 5],
      [5, 10],
      [5, 26],
      [10, 31],
      [14, 31],
      [19, 26],
    ],
  ],
  d: [
    [
      [5, 5],
      [13, 5],
      [19, 11],
      [19, 25],
      [13, 31],
      [5, 31],
      [5, 5],
    ],
  ],
  e: [
    [
      [19, 5],
      [5, 5],
      [5, 31],
      [19, 31],
    ],
    [
      [5, 18],
      [16, 18],
    ],
  ],
  f: [
    [
      [19, 5],
      [5, 5],
      [5, 31],
    ],
    [
      [5, 18],
      [16, 18],
    ],
  ],
  g: [
    [
      [19, 10],
      [14, 5],
      [10, 5],
      [5, 10],
      [5, 26],
      [10, 31],
      [14, 31],
      [19, 26],
      [19, 19],
      [13, 19],
    ],
  ],
  h: [
    [
      [5, 5],
      [5, 31],
    ],
    [
      [19, 5],
      [19, 31],
    ],
    [
      [5, 18],
      [19, 18],
    ],
  ],
  i: [
    [
      [12, 5],
      [12, 31],
    ],
    [
      [7, 5],
      [17, 5],
    ],
    [
      [7, 31],
      [17, 31],
    ],
  ],
  j: [
    [
      [19, 5],
      [19, 26],
      [14, 31],
      [10, 31],
      [5, 26],
    ],
  ],
  k: [
    [
      [5, 5],
      [5, 31],
    ],
    [
      [19, 5],
      [6, 18],
      [19, 31],
    ],
  ],
  l: [
    [
      [5, 5],
      [5, 31],
      [19, 31],
    ],
  ],
  m: [
    [
      [4, 31],
      [4, 5],
      [12, 17],
      [20, 5],
      [20, 31],
    ],
  ],
  n: [
    [
      [5, 31],
      [5, 5],
      [19, 31],
      [19, 5],
    ],
  ],
  o: [
    [
      [10, 5],
      [14, 5],
      [19, 10],
      [19, 26],
      [14, 31],
      [10, 31],
      [5, 26],
      [5, 10],
      [10, 5],
    ],
  ],
  p: [
    [
      [5, 31],
      [5, 5],
      [14, 5],
      [19, 10],
      [19, 15],
      [14, 20],
      [5, 20],
    ],
  ],
  q: [
    [
      [10, 5],
      [14, 5],
      [19, 10],
      [19, 26],
      [14, 31],
      [10, 31],
      [5, 26],
      [5, 10],
      [10, 5],
    ],
    [
      [13, 24],
      [20, 32],
    ],
  ],
  r: [
    [
      [5, 31],
      [5, 5],
      [14, 5],
      [19, 10],
      [19, 14],
      [14, 19],
      [5, 19],
    ],
    [
      [12, 19],
      [19, 31],
    ],
  ],
  s: [
    [
      [19, 9],
      [15, 5],
      [9, 5],
      [5, 9],
      [5, 14],
      [9, 18],
      [15, 18],
      [19, 22],
      [19, 27],
      [15, 31],
      [9, 31],
      [5, 27],
    ],
  ],
  t: [
    [
      [5, 5],
      [19, 5],
    ],
    [
      [12, 5],
      [12, 31],
    ],
  ],
  u: [
    [
      [5, 5],
      [5, 26],
      [10, 31],
      [14, 31],
      [19, 26],
      [19, 5],
    ],
  ],
  v: [
    [
      [5, 5],
      [12, 31],
      [19, 5],
    ],
  ],
  w: [
    [
      [4, 5],
      [7, 31],
      [12, 17],
      [17, 31],
      [20, 5],
    ],
  ],
  x: [
    [
      [5, 5],
      [19, 31],
    ],
    [
      [19, 5],
      [5, 31],
    ],
  ],
  y: [
    [
      [5, 5],
      [12, 18],
      [19, 5],
    ],
    [
      [12, 18],
      [12, 31],
    ],
  ],
  z: [
    [
      [5, 5],
      [19, 5],
      [5, 31],
      [19, 31],
    ],
  ],
};
/** The strokes of a small letter, each a line in a box of 24 by 36. Paint on the ground uses them
 *  too. None for any other sign. */
export const letterLines = (sign: string): readonly (readonly Point[])[] =>
  Object.hasOwn(LETTERS, sign) ? LETTERS[sign] : [];

for (const [letter, strokes] of Object.entries(LETTERS))
  panel(`letter-${letter}`, 24, 36, M.floorD, (c) => {
    for (const line of strokes)
      for (let i = 1; i < line.length; i++)
        c.p(sd.capsule(...line[i - 1], ...line[i], PEN), { mat: M.white });
  });

panel("arrow", 48, 48, M.floorD, (c) => {
  c.p(
    sd.poly([
      [24, 4],
      [44, 26],
      [32, 26],
      [32, 44],
      [16, 44],
      [16, 26],
      [4, 26],
    ]),
    { mat: M.white },
  );
});
panel("chevrons", 64, 32, M.floorD, (c) => {
  for (let i = 0; i < 3; i++) {
    const x = 8 + i * 18;
    c.p(
      sd.poly([
        [x, 4],
        [x + 8, 4],
        [x + 18, 16],
        [x + 8, 28],
        [x, 28],
        [x + 10, 16],
      ]),
      { mat: M.hazard },
    );
  }
});
